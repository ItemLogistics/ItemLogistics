using System.Globalization;
using Certes;
using Certes.Acme;
using Certes.Acme.Resource;
using InventoryStore.Infrastructure.Https;

namespace InventoryStore.App.Services;

// Gets the certificate from Let's Encrypt (ACME) and renews it. Checks at start and then once a
// day; a new certificate is ordered when there is none or the current one expires within 30 days.
// The domain is confirmed as LettuceEncrypt did: TLS-ALPN-01 on port 443 first, then HTTP-01 on
// port 80. Errors are logged and tried again later (see AcmeSchedule), they never stop the app.
//
// Configuration, for tests against a local ACME server (Pebble), not shown in the UI:
//   Https:AcmeDirectory        ACME directory URL, default Let's Encrypt production
//   Https:AcmeCheckInterval    TimeSpan, default 1.00:00:00, at least 1 hour against Let's Encrypt
//   Https:AcmeRetryAfterError  TimeSpan, first wait after an error, only for another directory
//                              (default and always against Let's Encrypt: 1 hour; never below 5 minutes)
// The ACME server's own HTTPS certificate is checked as usual; a test CA has to be trusted by the system.
internal sealed class LetsEncryptService : BackgroundService
{
    private static readonly TimeSpan RenewBefore = TimeSpan.FromDays(30);
    private static readonly TimeSpan RequestTimeout = TimeSpan.FromSeconds(30);
    private static readonly TimeSpan Poll = TimeSpan.FromSeconds(2);
    private const int Polls = 60;
    private const string AccountDoesNotExist = "urn:ietf:params:acme:error:accountDoesNotExist";
    private const string Unauthorized = "urn:ietf:params:acme:error:unauthorized";
    private const string BadNonce = "urn:ietf:params:acme:error:badNonce";

    private readonly LetsEncryptSettings _settings;
    private readonly AcmeCertificateSelector _certificate;
    private readonly AcmeChallenges _challenges;
    private readonly IHostApplicationLifetime _lifetime;
    private readonly ILogger<LetsEncryptService> _logger;
    private readonly AcmeFiles _files;
    private readonly Uri _directory;
    private readonly TimeSpan _checkInterval;
    private readonly TimeSpan _firstRetry;

    // Made in ExecuteAsync: its requests end when the app stops.
    private HttpClient _http = null!;
    // An account created at the certificate authority whose file could not be written yet.
    private AcmeAccount? _unsavedAccount;

    public LetsEncryptService(LetsEncryptSettings settings, AcmeCertificateSelector certificate, AcmeChallenges challenges,
        IConfiguration config, IHostApplicationLifetime lifetime, ILogger<LetsEncryptService> logger)
    {
        _settings = settings;
        _certificate = certificate;
        _challenges = challenges;
        _lifetime = lifetime;
        _logger = logger;
        _files = settings.Files;
        _directory = ReadDirectory(config["Https:AcmeDirectory"]);
        var testServer = _directory != WellKnownServers.LetsEncryptV2;
        _checkInterval = AcmeSchedule.CheckInterval(ReadTime(config, "Https:AcmeCheckInterval"), testServer);
        _firstRetry = AcmeSchedule.FirstRetry(ReadTime(config, "Https:AcmeRetryAfterError"), testServer);
    }

    protected override async Task ExecuteAsync(CancellationToken stop)
    {
        using var http = new HttpClient(new StopHandler(stop)) { Timeout = RequestTimeout };
        _http = http;
        try
        {
            // The challenge can only be answered once Kestrel listens.
            await WaitForStartAsync(stop);
        }
        catch (OperationCanceledException)
        {
            return;
        }
        _logger.LogInformation("Let's Encrypt: certificate authority {Directory}, check every {Interval}",
            _directory, _checkInterval);

        var failures = 0;
        while (!stop.IsCancellationRequested)
        {
            var wait = _checkInterval;
            try
            {
                await CheckAsync(stop);
                failures = 0;
            }
            catch (OperationCanceledException) when (stop.IsCancellationRequested)
            {
                return;
            }
            catch (Exception ex)
            {
                failures++;
                var refused = Refused(ex);
                wait = AcmeSchedule.RetryDelay(failures, _firstRetry, _checkInterval, refused);
                _logger.LogWarning(ex, "Let's Encrypt: could not get a certificate for {Domain} from {Directory} " +
                    "(failure {Failures} in a row{Refused}). Next try in {Wait}.",
                    _settings.Domain, _directory, failures, refused ? ", refused by the certificate authority" : "", wait);
            }

            try
            {
                await Task.Delay(wait, stop);
            }
            catch (OperationCanceledException)
            {
                return;
            }
        }
    }

    // The certificate authority said no (authorization or order invalid, or another 4xx answer):
    // trying again soon would not help and counts against Let's Encrypt's limits.
    private static bool Refused(Exception ex) => ex is AcmeRefusedException
        || ex is AcmeRequestException { Error: { } error } && (int)error.Status is >= 400 and < 500 && error.Type != BadNonce;

    private async Task WaitForStartAsync(CancellationToken stop)
    {
        var started = new TaskCompletionSource(TaskCreationOptions.RunContinuationsAsynchronously);
        using var registration = _lifetime.ApplicationStarted.Register(() => started.TrySetResult());
        await started.Task.WaitAsync(stop);
    }

    private async Task CheckAsync(CancellationToken stop)
    {
        var current = _certificate.Current;
        if (!AcmeFiles.NeedsRenewal(current, DateTimeOffset.Now, RenewBefore))
        {
            _logger.LogDebug("Let's Encrypt: the certificate for {Domain} is valid until {NotAfter:u}, nothing to do",
                _settings.Domain, current!.NotAfter.ToUniversalTime());
            return;
        }

        if (current is null)
            _logger.LogInformation("Let's Encrypt: requesting a certificate for {Domain}", _settings.Domain);
        else
            _logger.LogInformation("Let's Encrypt: renewing the certificate for {Domain}, it expires {NotAfter:u}",
                _settings.Domain, current.NotAfter.ToUniversalTime());

        var acme = await SignInAsync(stop);
        var certificate = await OrderAsync(acme, stop);

        _certificate.Use(certificate);
        _logger.LogInformation("Let's Encrypt: new certificate {Thumbprint} for {Domain}, valid until {NotAfter:u}",
            certificate.Certificate.Thumbprint, _settings.Domain, certificate.Certificate.NotAfter.ToUniversalTime());
        try
        {
            _logger.LogInformation("Let's Encrypt: certificate saved to {File}", _files.SaveCertificate(certificate));
        }
        catch (Exception ex)
        {
            // It is served all the same; not ordering it again keeps clear of Let's Encrypt's limits.
            _logger.LogWarning(ex, "Let's Encrypt: could not save the certificate, it is ordered again after the next restart");
        }
    }

    // The stored account if the certificate authority still knows it, else a new one.
    private async Task<IAcmeContext> SignInAsync(CancellationToken stop)
    {
        var stored = _unsavedAccount ?? _files.LoadAccount(_directory, (file, ex) =>
            _logger.LogWarning("Let's Encrypt: could not read the account {File}: {Error}", file, ex.Message));
        if (stored is not null)
        {
            var acme = Context(KeyFactory.FromDer(stored.PrivateKey));
            try
            {
                // The terms of service were agreed to when the account was created.
                var account = await acme.Account();
                var resource = await account.Resource();
                if (resource.Status == AccountStatus.Valid)
                {
                    _logger.LogInformation("Let's Encrypt: using the existing account {Id}", stored.Id);
                    await UpdateContactAsync(account, resource, stored);
                    return acme;
                }
                _logger.LogWarning("Let's Encrypt: the stored account {Id} is {Status}, creating a new one", stored.Id, resource.Status);
            }
            catch (AcmeRequestException ex) when (ex.Error?.Type is AccountDoesNotExist or Unauthorized)
            {
                // Unknown to this certificate authority, or deactivated. Other errors are tried again later.
                _logger.LogWarning("Let's Encrypt: the stored account {Id} was not accepted ({Error}), creating a new one",
                    stored.Id, ex.Error?.Detail ?? ex.Message);
            }
        }
        stop.ThrowIfCancellationRequested();

        var key = KeyFactory.NewKey(KeyAlgorithm.ES256);
        var created = Context(key);
        var context = await created.NewAccount(Contact(), termsOfServiceAgreed: true);
        var id = int.TryParse(context.Location.Segments.Last(), out var number) ? number : 0;
        _logger.LogInformation("Let's Encrypt: created account {Id}", id);
        SaveAccount(new AcmeAccount(id, Emails(), key.ToDer()));
        return created;
    }

    // The e-mail address changed in the settings: tell the certificate authority, then update the
    // account file (same name and id, so an older version still finds it). A blank address removes it.
    private async Task UpdateContactAsync(IAccountContext account, Account resource, AcmeAccount stored)
    {
        var contact = Contact();
        if (!(resource.Contact ?? []).SequenceEqual(contact, StringComparer.OrdinalIgnoreCase))
        {
            try
            {
                await account.Update(contact);
                _logger.LogInformation("Let's Encrypt: contact of account {Id} changed to {Contact}",
                    stored.Id, contact.Count == 0 ? "(none)" : string.Join(", ", contact));
            }
            catch (AcmeRequestException ex)
            {
                // Not needed for the certificate; tried again with the next order.
                _logger.LogWarning("Let's Encrypt: could not change the contact of account {Id}: {Error}",
                    stored.Id, ex.Error?.Detail ?? ex.Message);
                if (_unsavedAccount is not null) SaveAccount(_unsavedAccount);
                return;
            }
        }
        var emails = Emails();
        if (_unsavedAccount is not null || !stored.EmailAddresses.SequenceEqual(emails, StringComparer.OrdinalIgnoreCase))
            SaveAccount(stored with { EmailAddresses = emails });
    }

    // A failed save is no reason to give up the account: it stays in memory and is used, and saved,
    // on the next order; a new account per retry would pile up at the certificate authority.
    private void SaveAccount(AcmeAccount account)
    {
        try
        {
            var file = _files.SaveAccount(_directory, account);
            _unsavedAccount = null;
            _logger.LogInformation("Let's Encrypt: account {Id} saved to {File}", account.Id, file);
        }
        catch (Exception ex)
        {
            _unsavedAccount = account;
            _logger.LogWarning("Let's Encrypt: could not save account {Id}, it is kept in memory and saved later: {Error}",
                account.Id, ex.Message);
        }
    }

    private string[] Emails() => _settings.Email?.Trim() is { Length: > 0 } email ? [email] : [];

    private List<string> Contact() => Emails().Select(email => "mailto:" + email).ToList();

    private AcmeContext Context(IKey accountKey) => new(_directory, accountKey, new AcmeHttpClient(_directory, _http));

    // TLS-ALPN-01 first, as LettuceEncrypt did. A failed challenge makes the whole authorization
    // invalid, so HTTP-01 needs a new order.
    private async Task<AcmeCertificate> OrderAsync(IAcmeContext acme, CancellationToken stop)
    {
        try
        {
            return await OrderAsync(acme, tlsAlpn: true, stop);
        }
        catch (TlsAlpnFailedException ex)
        {
            _logger.LogInformation("Let's Encrypt: TLS-ALPN-01 on port 443 did not confirm {Domain} ({Error}), trying HTTP-01 on port 80",
                _settings.Domain, ex.InnerException?.Message);
            return await OrderAsync(acme, tlsAlpn: false, stop);
        }
    }

    private async Task<AcmeCertificate> OrderAsync(IAcmeContext acme, bool tlsAlpn, CancellationToken stop)
    {
        var domain = _settings.Domain;
        var order = await acme.NewOrder([domain]);
        foreach (var authorization in await order.Authorizations())
        {
            stop.ThrowIfCancellationRequested();
            if ((await authorization.Resource()).Status == AuthorizationStatus.Valid) continue;

            if (tlsAlpn && await authorization.TlsAlpn() is { } tls)
            {
                _challenges.AddTlsAlpn(domain, AcmeChallenges.TlsAlpnCertificate(acme.AccountKey, tls.Token, domain));
                try
                {
                    await ConfirmAsync(authorization, tls, "TLS-ALPN-01", stop);
                    continue;
                }
                catch (Exception ex) when (ex is AcmeRefusedException or TimeoutException)
                {
                    throw new TlsAlpnFailedException(ex);
                }
                finally
                {
                    _challenges.RemoveTlsAlpn(domain);
                }
            }

            var http = await authorization.Http()
                ?? throw new AcmeRefusedException("The certificate authority offers neither TLS-ALPN-01 nor HTTP-01.");
            _challenges.AddHttp(http.Token, http.KeyAuthz);
            try
            {
                await ConfirmAsync(authorization, http, "HTTP-01", stop);
            }
            finally
            {
                _challenges.RemoveHttp(http.Token);
            }
        }
        stop.ThrowIfCancellationRequested();

        // Finalized here rather than with Certes' Generate, whose waits cannot be cancelled on stop.
        await WaitForOrderAsync(order, await order.Resource(), stop);
        var key = KeyFactory.NewKey(KeyAlgorithm.ES256);
        await WaitForOrderAsync(order, await order.Finalize(new CsrInfo { CommonName = domain }, key), stop);
        var chain = await order.Download();
        return AcmeFiles.FromPem(chain.Certificate.ToPem(), chain.Issuers.Select(issuer => issuer.ToPem()), key.ToPem());
    }

    private async Task ConfirmAsync(IAuthorizationContext authorization, IChallengeContext challenge, string type, CancellationToken stop)
    {
        _logger.LogInformation("Let's Encrypt: confirming {Domain} with {Type}", _settings.Domain, type);
        await challenge.Validate();
        for (var i = 0; i < Polls; i++)
        {
            var resource = await authorization.Resource();
            switch (resource.Status)
            {
                case AuthorizationStatus.Valid:
                    return;
                case AuthorizationStatus.Pending or null:
                    await Task.Delay(Poll, stop);
                    continue;
                default:
                    var errors = resource.Challenges?.Where(c => c.Error is not null)
                        .Select(c => $"{c.Error.Type}: {c.Error.Detail}") ?? [];
                    throw new AcmeRefusedException(
                        $"Domain {_settings.Domain} not confirmed with {type}, authorization {resource.Status}: {string.Join("; ", errors)}");
            }
        }
        throw new TimeoutException($"Domain {_settings.Domain} not confirmed with {type} within {Poll * Polls}.");
    }

    // Waits while the order is pending or processing; it has to end ready or valid.
    private async Task WaitForOrderAsync(IOrderContext order, Order resource, CancellationToken stop)
    {
        for (var i = 0; resource.Status is OrderStatus.Pending or OrderStatus.Processing or null; i++)
        {
            if (i == Polls) throw new TimeoutException($"The order for {_settings.Domain} is still {resource.Status}.");
            await Task.Delay(TimeSpan.FromSeconds(Math.Clamp(order.RetryAfter, 1, 10)), stop);
            resource = await order.Resource();
        }
        if (resource.Status is not (OrderStatus.Ready or OrderStatus.Valid))
            throw new AcmeRefusedException($"The order for {_settings.Domain} is {resource.Status}: {resource.Error}");
    }

    private Uri ReadDirectory(string? value)
    {
        if (string.IsNullOrWhiteSpace(value)) return WellKnownServers.LetsEncryptV2;
        if (Uri.TryCreate(value, UriKind.Absolute, out var uri) && uri.Scheme == Uri.UriSchemeHttps) return uri;
        _logger.LogWarning("Let's Encrypt: Https:AcmeDirectory {Value} is no https URL, using {Default}", value, WellKnownServers.LetsEncryptV2);
        return WellKnownServers.LetsEncryptV2;
    }

    private TimeSpan? ReadTime(IConfiguration config, string key)
    {
        var value = config[key];
        if (string.IsNullOrWhiteSpace(value)) return null;
        if (TimeSpan.TryParse(value, CultureInfo.InvariantCulture, out var time) && time > TimeSpan.Zero) return time;
        _logger.LogWarning("Let's Encrypt: {Key} {Value} is no positive time span, using the default", key, value);
        return null;
    }

    // Ends the ACME requests when the app stops, so a hanging server does not hold up the stop.
    private sealed class StopHandler(CancellationToken stop) : DelegatingHandler(new SocketsHttpHandler())
    {
        protected override async Task<HttpResponseMessage> SendAsync(HttpRequestMessage request, CancellationToken cancellationToken)
        {
            using var linked = CancellationTokenSource.CreateLinkedTokenSource(cancellationToken, stop);
            return await base.SendAsync(request, linked.Token);
        }
    }

    private sealed class AcmeRefusedException(string message) : Exception(message);

    private sealed class TlsAlpnFailedException(Exception inner) : Exception(inner.Message, inner);
}
