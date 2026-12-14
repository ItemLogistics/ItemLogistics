namespace InventoryStore.Application.DTOs;

/// <summary>Everything a scanned code stands for. LocationGone: it is the label of a location that was deleted or merged.</summary>
public record ScanResultDto(ScannedLocationDto? Location, bool LocationGone, IReadOnlyList<InventoryItemDto> Items, ClientDto? Client = null);

public record ScannedLocationDto(int Id, string Name, IReadOnlyList<InventoryItemDto> Contents);
