namespace InventoryStore.Infrastructure.Https;

// When the Let's Encrypt service looks again: the regular check, and the retry after errors.
// Let's Encrypt pauses an account for a domain after too many failed validations in a row, so
// failures in a row wait longer and longer, and a refusal by the certificate authority waits at
// least until the next regular check.
public static class AcmeSchedule
{
    public static readonly TimeSpan DefaultCheckInterval = TimeSpan.FromDays(1);
    public static readonly TimeSpan MinCheckInterval = TimeSpan.FromHours(1);
    public static readonly TimeSpan MaxCheckInterval = TimeSpan.FromDays(30); // Task.Delay takes at most 49 days

    public static readonly TimeSpan DefaultRetry = TimeSpan.FromHours(1);
    public static readonly TimeSpan MinRetry = TimeSpan.FromMinutes(5);
    public static readonly TimeSpan MaxRetry = TimeSpan.FromDays(1);

    // The configured check interval, default once a day. Against Let's Encrypt at least an hour;
    // a test server (another ACME directory) may be checked more often.
    public static TimeSpan CheckInterval(TimeSpan? configured, bool testServer)
    {
        var interval = configured ?? DefaultCheckInterval;
        if (!testServer && interval < MinCheckInterval) interval = MinCheckInterval;
        return interval > MaxCheckInterval ? MaxCheckInterval : interval;
    }

    // The wait after the first error: an hour. Only a test server may take another value, never
    // less than 5 minutes, whatever the check interval.
    public static TimeSpan FirstRetry(TimeSpan? configured, bool testServer)
    {
        if (!testServer || configured is not { } retry) return DefaultRetry;
        if (retry < MinRetry) return MinRetry;
        return retry > MaxRetry ? MaxRetry : retry;
    }

    // The wait after the given number of failures in a row (1 = the first): doubled each time up
    // to a day. When the certificate authority refused (authorization or order invalid), at least
    // the check interval.
    public static TimeSpan RetryDelay(int failures, TimeSpan firstRetry, TimeSpan checkInterval, bool refused)
    {
        var delay = firstRetry < MinRetry ? MinRetry : firstRetry;
        for (var i = 1; i < failures && delay < MaxRetry; i++) delay += delay;
        if (delay > MaxRetry) delay = MaxRetry;
        return refused && delay < checkInterval ? checkInterval : delay;
    }
}
