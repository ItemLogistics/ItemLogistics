using System.Globalization;
using InventoryStore.Application.DTOs;
using InventoryStore.Application.Interfaces.Services;
using InventoryStore.Domain.Entities;
using InventoryStore.Domain.Enums;
using InventoryStore.Domain.Interfaces.Repositories;

namespace InventoryStore.Application.Services;

public class ClientImportService : IClientImportService
{
    // Four digits for the year: in a date of birth, 45 could be 1945 or 2045.
    private static readonly string[] DateFormats = ["yyyy-M-d", "d.M.yyyy", "M/d/yyyy"];

    private readonly IClientRepository _clients;
    private readonly IStockTransaction _transaction;
    private readonly INumberTemplateService _numbers;

    public ClientImportService(IClientRepository clients, IStockTransaction transaction, INumberTemplateService numbers)
    {
        _clients = clients;
        _transaction = transaction;
        _numbers = numbers;
    }

    public async Task<ClientImportResultDto> ImportAsync(TextReader csv, int? numberTemplateId = null)
    {
        var records = CsvRecordReader.Read(await csv.ReadToEndAsync()).ToList();
        // Nobody else can give away a number while the rows are checked
        return await _transaction.RunAsync(() => ImportAsync(records, numberTemplateId));
    }

    private async Task<ClientImportResultDto> ImportAsync(List<IReadOnlyList<string>> records, int? numberTemplateId)
    {
        var columns = records.Count == 0 ? new Dictionary<string, int>() : MapColumns(records[0]);
        if (!columns.ContainsKey("name") && !columns.ContainsKey("firstname"))
            return new ClientImportResultDto(0, 0, [T("The first row must be a header with a Name or FirstName column.")]);

        var imported = new List<Client>();
        var skipped = 0;
        var errors = new List<string>();
        // Read and saved only once: nothing else can be booked while the import runs
        var existing = (await _clients.GetAllAsync()).ToList();
        var names = existing.Select(c => c.DisplayName).ToHashSet(StringComparer.OrdinalIgnoreCase);
        var numbers = existing.Where(c => c.Number is not null)
            .ToDictionary(c => c.Number!, c => c.DisplayName, StringComparer.OrdinalIgnoreCase);

        for (var i = 1; i < records.Count; i++)
        {
            var record = records[i];
            if (record.All(string.IsNullOrEmpty)) continue;

            string? Value(string column) =>
                columns.TryGetValue(column, out var index) && index < record.Count && record[index].Length > 0
                    ? record[index]
                    : null;

            var (firstName, lastName) = NameFrom(Value("firstname"), Value("lastname"), Value("name"));
            if (firstName is null)
            {
                errors.Add(T("Row {0}: no name.", i + 1));
                continue;
            }

            var birthText = Value("dateofbirth");
            DateOnly birth = default;
            if (birthText is not null && !DateOnly.TryParseExact(
                    birthText, DateFormats, CultureInfo.InvariantCulture, DateTimeStyles.None, out birth))
            {
                errors.Add(T("Row {0}: date of birth must look like 1990-04-02 or 4/2/1990.", i + 1));
                continue;
            }

            var client = new Client
            {
                FirstName   = firstName,
                LastName    = lastName,
                Phone       = Value("phone"),
                Email       = Value("email"),
                DateOfBirth = birthText is null ? null : birth,
                Address     = Value("address"),
                Notes       = Value("notes")
            };
            if (names.Contains(client.DisplayName))
            {
                skipped++;
                continue;
            }

            var number = (Value("customernumber") ?? Value("number"))?.Trim();
            if (number is "") number = null;
            if (number is not null && numbers.TryGetValue(number, out var owner))
            {
                errors.Add(T("Row {0}: the customer number {1} already belongs to {2}.", i + 1, number, owner));
                continue;
            }

            client.Number = number;
            if (number is not null) numbers.Add(number, client.DisplayName);
            names.Add(client.DisplayName);
            imported.Add(client);
        }

        // After all rows, so that a number typed in a later row is not given away before
        if (numberTemplateId is not null)
        {
            var withoutNumber = imported.Where(c => c.Number is null).ToList();
            var given = await _numbers.TakeManyAsync(numberTemplateId, NumberKind.Client, withoutNumber.Count, numbers.Keys);
            foreach (var (client, number) in withoutNumber.Zip(given))
                client.Number = number;
        }

        await _clients.CreateManyAsync(imported);
        return new ClientImportResultDto(imported.Count, skipped, errors);
    }

    // "First Name", "first_name" and "FirstName" are the same column.
    private static Dictionary<string, int> MapColumns(IReadOnlyList<string> header)
    {
        var columns = new Dictionary<string, int>();
        for (var i = 0; i < header.Count; i++)
        {
            var key = new string(header[i].Where(char.IsLetter).ToArray()).ToLowerInvariant();
            columns.TryAdd(key, i);
        }
        return columns;
    }

    private static (string? First, string? Last) NameFrom(string? firstName, string? lastName, string? fullName)
    {
        if (firstName is not null) return (firstName, lastName);
        var parts = fullName?.Split(' ', 2, StringSplitOptions.RemoveEmptyEntries | StringSplitOptions.TrimEntries);
        return parts is { Length: > 0 } ? (parts[0], parts.Length > 1 ? parts[1] : null) : (null, null);
    }
}
