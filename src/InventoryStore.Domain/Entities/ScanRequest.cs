namespace InventoryStore.Domain.Entities;

/// <summary>
/// A list of scanned items that was booked (Terminal "Scan several"), saved together with its bookings. The same request
/// id of the same user sent again, also after a restart, gets the saved result and books nothing. A list the user discarded
/// is saved too, without bookings, so that a request with its id that arrives late books nothing.
/// </summary>
public class ScanRequest
{
    public int Id { get; set; }
    public int UserId { get; set; }
    public string RequestId { get; set; } = string.Empty;
    public DateTime CreatedAt { get; set; }

    // The answer of the booking as JSON; empty for a discarded list
    public string Result { get; set; } = string.Empty;

    // Asked about and not booked: the list was discarded, and its id books nothing any more
    public bool Discarded { get; set; }
}
