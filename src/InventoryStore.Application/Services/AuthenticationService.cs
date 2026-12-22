using InventoryStore.Application.DTOs;
using InventoryStore.Application.Interfaces.Services;
using InventoryStore.Domain.Entities;
using InventoryStore.Domain.Enums;
using InventoryStore.Domain.Interfaces.Repositories;

namespace InventoryStore.Application.Services;

public class AuthenticationService : IUserAuthService
{
    private readonly IUserRepository _userRepository;
    private readonly IActivityLogRepository _activityLogRepository;
    private readonly IPasswordHasher _passwordHasher;
    private readonly IHostingMode _hostingMode;

    public AuthenticationService(
        IUserRepository userRepository,
        IActivityLogRepository activityLogRepository,
        IPasswordHasher passwordHasher,
        IHostingMode hostingMode)
    {
        _userRepository = userRepository;
        _activityLogRepository = activityLogRepository;
        _passwordHasher = passwordHasher;
        _hostingMode = hostingMode;
    }

    // In professional-services hosted mode the first admin account is locked. Returns its id so it
    // can be protected from changes and presented as a SYSTEM account; null when not in that mode.
    private async Task<int?> GetLockedAdminIdAsync() =>
        _hostingMode.IsProfessionalServicesHosted
            ? (await _userRepository.GetAdminAsync())?.Id
            : null;

    private async Task GuardLockedAccountAsync(int id, string message)
    {
        if (await GetLockedAdminIdAsync() == id)
            throw new InvalidOperationException(message);
    }

    // The rules of the Setup page for a new account: a username of at least 3 characters (trimmed) and a
    // password of at least 8. Returns the translated reason, or null when both are fine.
    public static string? NewUserRefusal(string? username, string? password)
    {
        if ((username ?? "").Trim().Length < 3) return T("Username must be at least 3 characters.");
        if ((password ?? "").Length < 8) return T("Password must be at least 8 characters.");
        return null;
    }

    public async Task<bool> IsSetupRequiredAsync() => !await _userRepository.AnyAsync();

    public async Task<User> SetupAdminAsync(string username, string? email, string password,
        string? firstName = null, string? lastName = null)
    {
        // Reachable without a login, so it may only ever create the first account
        if (!await IsSetupRequiredAsync())
            throw new InvalidOperationException("Setup has already been completed.");

        var admin = new User
        {
            Username = username.Trim(),
            FirstName = firstName?.Trim(),
            LastName = lastName?.Trim(),
            Email = email?.Trim(),
            PasswordHash = _passwordHasher.Hash(password),
            Role = UserRole.Admin,
            IsActive = true,
            CreatedAt = DateTime.UtcNow,
            // A sign-in of an account that was removed by a restore must never count for a new one with the same id
            SecurityStamp = SignInRules.NewStamp()
        };

        var created = await _userRepository.CreateAsync(admin);

        await _activityLogRepository.CreateAsync(new ActivityLog
        {
            UserId = created.Id,
            Username = created.Username,
            Action = "System",
            Details = "Initial admin account created"
        });

        return created;
    }

    public async Task<User?> ValidateCredentialsAsync(string username, string password)
    {
        var user = await _userRepository.GetByUsernameAsync(username);
        return user is null || !user.IsActive || !_passwordHasher.Verify(password, user.PasswordHash) ? null : user;
    }

    public async Task<string> ResetAdminPasswordAsync(string newPassword)
    {
        var admin = await _userRepository.GetAdminAsync()
            ?? throw new InvalidOperationException("No admin account found.");

        admin.PasswordHash = _passwordHasher.Hash(newPassword);
        admin.SecurityStamp = SignInRules.NewStamp();
        await _userRepository.UpdateAsync(admin);

        await _activityLogRepository.CreateAsync(new ActivityLog
        {
            UserId = admin.Id,
            Username = admin.Username,
            Action = "PasswordReset",
            Details = "Admin password reset on the server"
        });

        return admin.Username;
    }

    public async Task<UserDto?> GetUserAsync(int id)
    {
        var user = await _userRepository.GetByIdAsync(id);
        return user is null ? null : MapToDto(user, await GetLockedAdminIdAsync());
    }

    public async Task<IEnumerable<UserDto>> GetAllUsersAsync()
    {
        var users = await _userRepository.GetAllAsync();
        var lockedAdminId = await GetLockedAdminIdAsync();
        return users.Select(u => MapToDto(u, lockedAdminId)).ToList();
    }

    public async Task<UserDto> CreateUserAsync(CreateUserDto dto)
    {
        dto = dto with { Username = (dto.Username ?? "").Trim(), Password = dto.Password ?? "" };
        if (NewUserRefusal(dto.Username, dto.Password) is { } refusal) throw new InvalidOperationException(refusal);
        var existing = await _userRepository.GetByUsernameAsync(dto.Username);
        if (existing is not null)
            throw new InvalidOperationException(T("Username '{0}' is already taken.", dto.Username));

        var user = new User
        {
            Username = dto.Username,
            FirstName = dto.FirstName?.Trim(),
            LastName = dto.LastName?.Trim(),
            Email = dto.Email?.Trim(),
            PasswordHash = _passwordHasher.Hash(dto.Password),
            Role = dto.Role,
            IsActive = true,
            CreatedAt = DateTime.UtcNow,
            // A sign-in of an account that was removed by a restore must never count for a new one with the same id
            SecurityStamp = SignInRules.NewStamp()
        };

        var created = await _userRepository.CreateAsync(user);

        await _activityLogRepository.CreateAsync(new ActivityLog
        {
            UserId = created.Id,
            Username = created.Username,
            Action = "Created",
            EntityType = "User",
            EntityId = created.Id,
            Details = $"User '{created.Username}' created"
        });

        return MapToDto(created);
    }

    public async Task<string?> UpdateUserAsync(int id, UpdateUserDto dto)
    {
        await GuardLockedAccountAsync(id, T("This is a protected system account and cannot be modified."));
        var user = await _userRepository.GetByIdAsync(id)
            ?? throw new KeyNotFoundException(T("User {0} not found.", id));

        user.FirstName = dto.FirstName?.Trim();
        user.LastName = dto.LastName?.Trim();
        user.Email = dto.Email?.Trim();
        // A new name only changes what is shown; a new role or suspension ends the sign-ins of the account
        var stamp = user.Role != dto.Role || user.IsActive != dto.IsActive ? SignInRules.NewStamp() : null;
        user.SecurityStamp = stamp ?? user.SecurityStamp;
        user.Role = dto.Role;
        user.IsActive = dto.IsActive;
        await _userRepository.UpdateAsync(user);
        return stamp;
    }

    public async Task<string> ResetUserPasswordAsync(int id, string newPassword)
    {
        var user = await _userRepository.GetByIdAsync(id)
            ?? throw new KeyNotFoundException(T("User {0} not found.", id));

        user.PasswordHash = _passwordHasher.Hash(newPassword);
        user.SecurityStamp = SignInRules.NewStamp();
        await _userRepository.UpdateAsync(user);

        await _activityLogRepository.CreateAsync(new ActivityLog
        {
            UserId = user.Id,
            Username = user.Username,
            Action = "PasswordReset",
            Details = $"Password reset for user '{user.Username}'"
        });
        return user.SecurityStamp;
    }

    public async Task SetUserSuspendedAsync(int id, bool suspended)
    {
        await GuardLockedAccountAsync(id, suspended
            ? T("This is a protected system account and cannot be suspended.")
            : T("This is a protected system account and cannot be changed."));
        var user = await _userRepository.GetByIdAsync(id)
            ?? throw new KeyNotFoundException(T("User {0} not found.", id));


        user.IsActive = !suspended;
        user.SecurityStamp = SignInRules.NewStamp();
        await _userRepository.UpdateAsync(user);

        await _activityLogRepository.CreateAsync(new ActivityLog
        {
            UserId = user.Id,
            Username = user.Username,
            Action = suspended ? "Suspended" : "Unsuspended",
            EntityType = "User",
            EntityId = user.Id,
            Details = $"User '{user.Username}' {(suspended ? "suspended" : "reactivated")}"
        });
    }

    public async Task DeleteUserAsync(int id)
    {
        await GuardLockedAccountAsync(id, T("This is a protected system account and cannot be deleted."));
        var user = await _userRepository.GetByIdAsync(id)
            ?? throw new KeyNotFoundException(T("User {0} not found.", id));


        await _userRepository.DeleteAsync(id);
    }

    private static UserDto MapToDto(User user, int? lockedAdminId = null) => new(
        user.Id,
        user.Username,
        user.FirstName,
        user.LastName,
        user.Email,
        user.Role,
        user.IsActive,
        user.CreatedAt,
        user.LastLoginAt,
        IsSystemLocked: lockedAdminId == user.Id
    );
}
