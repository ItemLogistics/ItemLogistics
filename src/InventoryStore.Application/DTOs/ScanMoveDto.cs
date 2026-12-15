namespace InventoryStore.Application.DTOs;

/// <summary>
/// Several scanned items booked in one step (Terminal "Scan several"). Where they go: the location (LocationId), a person
/// (To and/or ClientId), or back to their usual place when neither is given. RequestId is made by the page once per list,
/// so that the same list sent twice is booked once.
/// </summary>
public record ScanMoveDto(
    string RequestId,
    IReadOnlyList<ScanMoveRowDto> Rows,
    int? LocationId = null,
    string? To = null,
    int? ClientId = null,
    string? JobNumber = null);

/// <summary>
/// One scanned item. RecordId: whose pieces come back, if several people have it. MoveAll: a return onto another shelf
/// also makes that shelf the usual place of all pieces. Quantity is a long so that a number too large is refused for its
/// row, not by the reader of the request.
/// </summary>
public record ScanMoveRowDto(int ItemId, long Quantity = 1, int? RecordId = null, bool MoveAll = false);

public record ScanMoveResultDto(int Rows, IReadOnlyList<KitBackDto> KitsBack);

/// <summary>A kit whose parts all came back through the list. Only its own check-in counts the unused consumables.</summary>
public record KitBackDto(int KitId, string Name);

public enum PushKind { CheckOut, CheckIn }

/// <summary>A push message about one item. A list sends one message with a line for each.</summary>
public record ItemPush(PushKind Kind, string ItemName, string Who, int Quantity);
