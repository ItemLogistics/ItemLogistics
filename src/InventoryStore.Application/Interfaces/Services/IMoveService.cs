using InventoryStore.Application.DTOs;

namespace InventoryStore.Application.Interfaces.Services;

public interface IMoveService
{
    /// <summary>
    /// Books every row or none. A refused row ends in a <see cref="Services.ScanRowException"/> that names it.
    /// The same request id of the same user is booked once, also after a restart; a repeat gets the answer of the first.
    /// A discarded one (see <see cref="FindAsync"/>) is refused.
    /// </summary>
    Task<ScanMoveResultDto> MoveAsync(ScanMoveDto request, int userId, string username);

    /// <summary>
    /// The answer of the request id of this user if it was booked, otherwise null. A booking of it that is still running
    /// is waited for. Not booked, it is discarded: sent later, it books nothing. Requests are known for
    /// <see cref="Services.MoveService.Keep"/>.
    /// </summary>
    Task<ScanMoveResultDto?> FindAsync(string requestId, int userId);
}
