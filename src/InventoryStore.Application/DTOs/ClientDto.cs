namespace InventoryStore.Application.DTOs;

public record ClientDto(
    int Id,
    string FirstName,
    string? LastName,
    string? Phone,
    string? Email,
    DateOnly? DateOfBirth,
    string? Address,
    string? Notes,
    DateTime CreatedAt,
    DateTime UpdatedAt,
    string DisplayName,
    string? Number = null
);

public record CreateClientDto(
    string FirstName,
    string? LastName,
    string? Phone,
    string? Email,
    DateOnly? DateOfBirth,
    string? Address,
    string? Notes,
    string? Number = null,
    // Gives the next number of this template when no number was typed
    int? NumberTemplateId = null
);

public record UpdateClientDto(
    string FirstName,
    string? LastName,
    string? Phone,
    string? Email,
    DateOnly? DateOfBirth,
    string? Address,
    string? Notes,
    string? Number = null
);
