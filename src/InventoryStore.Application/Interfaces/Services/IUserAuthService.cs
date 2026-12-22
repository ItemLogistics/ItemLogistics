using InventoryStore.Application.DTOs;
using InventoryStore.Domain.Entities;

namespace InventoryStore.Application.Interfaces.Services;

public interface IUserAuthService
{
    Task<bool> IsSetupRequiredAsync();
    Task<User> SetupAdminAsync(string username, string? email, string password,
        string? firstName = null, string? lastName = null);
    Task<User?> ValidateCredentialsAsync(string username, string password);
    Task<string> ResetAdminPasswordAsync(string newPassword);
    Task<UserDto?> GetUserAsync(int id);
    Task<IEnumerable<UserDto>> GetAllUsersAsync();
    Task<UserDto> CreateUserAsync(CreateUserDto dto);
    Task<string?> UpdateUserAsync(int id, UpdateUserDto dto); // the new stamp, null if it kept its stamp
    Task<string> ResetUserPasswordAsync(int id, string newPassword); // the new stamp
    Task SetUserSuspendedAsync(int id, bool suspended);
    Task DeleteUserAsync(int id);
}
