using System.Net;
using System.Net.NetworkInformation;

namespace InventoryStore.Application.Services;

/// <summary>Tells whether an address in a request belongs to this computer. The sender of a request can choose it.</summary>
public static class OwnAddress
{
    public static bool IsThisComputer(string host)
    {
        try
        {
            var network = NetworkInterface.GetAllNetworkInterfaces().Select(n => n.GetIPProperties()).ToList();
            return Matches(host, Environment.MachineName,
                network.Select(n => n.DnsSuffix).Append(IPGlobalProperties.GetIPGlobalProperties().DomainName),
                network.SelectMany(n => n.UnicastAddresses).Select(a => a.Address));
        }
        catch (Exception ex) when (ex is NetworkInformationException or PlatformNotSupportedException)
        {
            return Matches(host, Environment.MachineName, [], []);
        }
    }

    /// <summary>Names count only if they are the name of the computer, alone or with a domain of its own network.</summary>
    public static bool Matches(string host, string machineName, IEnumerable<string?> domains, IEnumerable<IPAddress> addresses)
    {
        host = host.Trim('[', ']');
        if (IPAddress.TryParse(host, out var ip))
        {
            if (ip.IsIPv4MappedToIPv6) ip = ip.MapToIPv4();
            // Without the zone (%eth0), which is only valid on one computer
            return IPAddress.IsLoopback(ip) || addresses.Any(own => own.GetAddressBytes().SequenceEqual(ip.GetAddressBytes()));
        }

        return domains.Where(domain => !string.IsNullOrWhiteSpace(domain))
            .Select(domain => $"{machineName}.{domain!.Trim('.')}")
            .Append("localhost").Append(machineName).Append($"{machineName}.local")
            .Contains(host, StringComparer.OrdinalIgnoreCase);
    }
}
