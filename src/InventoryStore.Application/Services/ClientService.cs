using InventoryStore.Application.DTOs;
using InventoryStore.Application.Interfaces.Services;
using InventoryStore.Domain.Entities;
using InventoryStore.Domain.Enums;
using InventoryStore.Domain.Interfaces.Repositories;

namespace InventoryStore.Application.Services;

public class ClientService : IClientService
{
    private readonly IClientRepository _repo;
    private readonly IStockTransaction _transaction;
    private readonly INumberTemplateService _numbers;

    public ClientService(IClientRepository repo, IStockTransaction transaction, INumberTemplateService numbers)
    {
        _repo = repo;
        _transaction = transaction;
        _numbers = numbers;
    }

    public async Task<IEnumerable<ClientDto>> GetAllAsync()
        => (await _repo.GetAllAsync()).Select(Map);

    public async Task<ClientDto?> GetByIdAsync(int id)
    {
        var c = await _repo.GetByIdAsync(id);
        return c is null ? null : Map(c);
    }

    public async Task<IEnumerable<ClientDto>> SearchAsync(string query)
        => (await _repo.SearchAsync(query)).Select(Map);

    // One after the other, so that two people cannot give away the same number
    public Task<ClientDto> CreateAsync(CreateClientDto dto) => _transaction.RunAsync(async () =>
    {
        var client = new Client
        {
            // A typed or scanned number comes first
            Number      = await FreeNumberAsync(dto.Number, null)
                          ?? await _numbers.TakeAsync(dto.NumberTemplateId, NumberKind.Client),
            FirstName   = dto.FirstName.Trim(),
            LastName    = dto.LastName?.Trim(),
            Phone       = dto.Phone?.Trim(),
            Email       = dto.Email?.Trim(),
            DateOfBirth = dto.DateOfBirth,
            Address     = dto.Address?.Trim(),
            Notes       = dto.Notes?.Trim(),
            CreatedAt   = DateTime.UtcNow,
            UpdatedAt   = DateTime.UtcNow
        };
        return Map(await _repo.CreateAsync(client));
    });

    public Task<ClientDto> QuickCreateAsync(string name) => _transaction.RunAsync(async () =>
    {
        var parts     = name.Trim().Split(' ', 2, StringSplitOptions.RemoveEmptyEntries);
        var firstName = parts[0];
        var lastName  = parts.Length > 1 ? parts[1] : null;

        // Reuse an existing client when the name matches (case-insensitive) so that
        // "bob", "Bob" and "BOB" all link to the same client instead of duplicating.
        var existing = await _repo.GetByNameAsync(firstName, lastName);
        if (existing is not null)
            return Map(existing);

        // Without a choice to make, the only template gives the number
        var templates = await _numbers.IsOnAsync() ? await _numbers.GetAllAsync(NumberKind.Client) : [];
        var client = new Client
        {
            Number    = templates.Count == 1 ? await _numbers.TakeAsync(templates[0].Id, NumberKind.Client) : null,
            FirstName = firstName,
            LastName  = lastName,
            CreatedAt = DateTime.UtcNow,
            UpdatedAt = DateTime.UtcNow
        };
        return Map(await _repo.CreateAsync(client));
    });

    public Task UpdateAsync(int id, UpdateClientDto dto) => _transaction.RunAsync(async () =>
    {
        var client = await _repo.GetByIdAsync(id)
            ?? throw new KeyNotFoundException($"Client {id} not found.");
        client.Number      = await FreeNumberAsync(dto.Number, id);
        client.FirstName   = dto.FirstName.Trim();
        client.LastName    = dto.LastName?.Trim();
        client.Phone       = dto.Phone?.Trim();
        client.Email       = dto.Email?.Trim();
        client.DateOfBirth = dto.DateOfBirth;
        client.Address     = dto.Address?.Trim();
        client.Notes       = dto.Notes?.Trim();
        client.UpdatedAt   = DateTime.UtcNow;
        await _repo.UpdateAsync(client);
    });

    private async Task<string?> FreeNumberAsync(string? number, int? ownId)
    {
        if (string.IsNullOrWhiteSpace(number)) return null;
        number = number.Trim();
        if (await _repo.GetByNumberAsync(number) is { } owner && owner.Id != ownId)
            throw new InvalidOperationException(T("The customer number {0} already belongs to {1}.", number, owner.DisplayName));
        return number;
    }

    public async Task DeleteAsync(int id) => await _repo.DeleteAsync(id);

    internal static ClientDto Map(Client c) => new(
        c.Id, c.FirstName, c.LastName, c.Phone, c.Email, c.DateOfBirth,
        c.Address, c.Notes, c.CreatedAt, c.UpdatedAt, c.DisplayName, c.Number);
}
