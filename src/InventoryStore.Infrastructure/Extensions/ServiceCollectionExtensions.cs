using InventoryStore.Application.Interfaces.Services;
using InventoryStore.Application.Services;
using InventoryStore.Domain.Interfaces.Repositories;
using InventoryStore.Infrastructure.Data;
using InventoryStore.Infrastructure.Repositories;
using InventoryStore.Infrastructure.Security;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.DependencyInjection;


namespace InventoryStore.Infrastructure.Extensions;

public static class ServiceCollectionExtensions
{
    public static IServiceCollection AddInfrastructure(this IServiceCollection services, string connectionString)
    {
        services.AddDbContext<AppDbContext>(options =>
            options.UseSqlite(connectionString));

        services.AddScoped<IInventoryRepository, InventoryRepository>();
        services.AddScoped<ILocationRepository, LocationRepository>();
        services.AddScoped<INumberTemplateRepository, NumberTemplateRepository>();
        services.AddScoped<ICategoryRepository, CategoryRepository>();
        services.AddScoped<ITagRepository, TagRepository>();
        services.AddScoped<IUserRepository, UserRepository>();
        services.AddScoped<IActivityLogRepository, ActivityLogRepository>();
        services.AddScoped<IAppSettingRepository, AppSettingRepository>();
        services.AddScoped<ICheckoutRepository, CheckoutRepository>();
        services.AddScoped<IClientRepository, ClientRepository>();
        services.AddScoped<ISafetyDataSheetRepository, SafetyDataSheetRepository>();
        services.AddScoped<IItemCostRepository, ItemCostRepository>();
        services.AddScoped<IStockMovementRepository, StockMovementRepository>();
        services.AddScoped<IWebhookEndpointRepository, WebhookEndpointRepository>();
        services.AddScoped<IApiKeyRepository, ApiKeyRepository>();
        services.AddScoped<IKitRepository, KitRepository>();
        services.AddScoped<IVendorRepository, VendorRepository>();
        services.AddScoped<IMaintenanceRepository, MaintenanceRepository>();
        services.AddScoped<IPasswordResetTokenRepository, PasswordResetTokenRepository>();
        services.AddScoped<IScanRequestRepository, ScanRequestRepository>();

        services.AddSingleton<IPasswordHasher, PasswordHasher>();

        services.AddScoped<IStockTransaction, StockTransaction>();
        services.AddScoped<INtfyService, QueuedMessages>();
        services.AddScoped<IWebhookService, QueuedMessages>();
        services.AddScoped<IInventoryService, InventoryService>();
        services.AddScoped<ILocationService, LocationService>();
        services.AddScoped<INumberTemplateService, NumberTemplateService>();
        services.AddScoped<IScanService, ScanService>();
        services.AddScoped<IMoveService, MoveService>();
        services.AddSingleton<BookedRequests>();
        services.AddScoped<ICategoryService, CategoryService>();
        services.AddScoped<ITagService, TagService>();
        services.AddScoped<IUserAuthService, AuthenticationService>();
        services.AddScoped<IReportService, ReportService>();
        services.AddScoped<ISettingsService, SettingsService>();
        services.AddScoped<ICheckoutService, CheckoutService>();
        services.AddScoped<IClientService, ClientService>();
        services.AddScoped<IClientImportService, ClientImportService>();
        services.AddSingleton(TimeProvider.System);
        services.AddScoped<IJobReportService, JobReportService>();
        services.AddScoped<ICheckoutListService, CheckoutListService>();
        services.AddScoped<IKitService, KitService>();
        services.AddScoped<IVendorService, VendorService>();
        services.AddScoped<IMaintenanceService, MaintenanceService>();

        // Needs an IDatabaseSetup, which the app registers (NodeMigrate)
        services.AddScoped<DatabaseBackup>();

        return services;
    }
}
