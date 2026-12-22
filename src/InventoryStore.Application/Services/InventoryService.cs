using System.Text;
using InventoryStore.Application.DTOs;
using InventoryStore.Application.Interfaces.Services;
using InventoryStore.Application.Localization;
using InventoryStore.Domain.Entities;
using InventoryStore.Domain.Enums;
using InventoryStore.Domain.Interfaces.Repositories;

namespace InventoryStore.Application.Services;

public class InventoryService : IInventoryService
{
    private readonly IInventoryRepository _inventoryRepository;
    private readonly IActivityLogRepository _activityLogRepository;
    private readonly ICategoryRepository _categoryRepository;
    private readonly ITagRepository _tagRepository;
    private readonly ILocationService _locations;
    private readonly IWebhookService _webhooks;
    private readonly IStockTransaction _stock;
    private readonly INumberTemplateService _numbers;

    public InventoryService(
        IInventoryRepository inventoryRepository,
        IActivityLogRepository activityLogRepository,
        ICategoryRepository categoryRepository,
        ITagRepository tagRepository,
        ILocationService locations,
        IWebhookService webhooks,
        IStockTransaction stock,
        INumberTemplateService numbers)
    {
        _inventoryRepository  = inventoryRepository;
        _activityLogRepository = activityLogRepository;
        _categoryRepository   = categoryRepository;
        _tagRepository        = tagRepository;
        _locations            = locations;
        _webhooks             = webhooks;
        _stock                = stock;
        _numbers              = numbers;
    }

    // Takes the payload as it is now, not as it is when the message goes out.
    private void Webhook(string eventName, object payload) =>
        _stock.AfterCommit(() => _webhooks.DispatchAsync(eventName, payload));

    private static object ItemPayload(InventoryItem item) =>
        new { id = item.Id, name = item.Name, sku = item.SKU, quantity = item.Quantity };

    public async Task<IEnumerable<InventoryItemDto>> GetAllItemsAsync()
        => (await _inventoryRepository.GetAllAsync()).Select(MapToDto);

    public async Task<IEnumerable<InventoryItemDto>> SearchItemsAsync(string query)
        => (await _inventoryRepository.SearchAsync(query)).Select(MapToDto);

    public async Task<InventoryItemDto?> GetItemAsync(int id)
    {
        var item = await _inventoryRepository.GetByIdAsync(id);
        return item is null ? null : MapToDto(item);
    }

    private async Task EnsureLocationAsync(InventoryItem item, string? location, int? categoryId, bool locationRequired)
    {
        // Kits hold no stock of their own, so they never need a location.
        if (item is KitItem || !string.IsNullOrWhiteSpace(location)) return;

        if (locationRequired)
            throw new InvalidOperationException(T("Location is required for this item."));

        if (categoryId.HasValue
            && await _categoryRepository.GetByIdAsync(categoryId.Value) is { LocationRequired: true } category)
            throw new InvalidOperationException(T("Location is required for items in category '{0}'.", category.Name));
    }

    // A location that was not changed stays as it is written, even if another one differs only in upper and lower case.
    private async Task<string?> LocationNameAsync(string? entered, string? current = null) =>
        string.IsNullOrWhiteSpace(entered)          ? null
        : entered.Trim() == current?.Trim()         ? current
        : await _locations.FindOrCreateAsync(entered);

    public Task<InventoryItemDto> CreateItemAsync(CreateInventoryItemDto dto, int userId, string username) =>
        CreateItemAsync(dto, userId, username, []);

    /// <param name="notSavedYet">Numbers a template must not give, such as the SKUs in the rows of an import</param>
    private Task<InventoryItemDto> CreateItemAsync(CreateInventoryItemDto dto, int userId, string username,
        IReadOnlyCollection<string> notSavedYet) => _stock.RunAsync(async () =>
    {
        InventoryItem item = dto.ItemType switch
        {
            ItemType.Reusable => new ReusableItem(),
            ItemType.Kit      => new KitItem { AllowPartial = dto.AllowPartial },
            _                 => new ConsumableItem()
        };

        await EnsureLocationAsync(item, dto.Location, dto.CategoryId, dto.LocationRequired);

        item.Name            = dto.Name.Trim();
        item.Quantity        = dto.Quantity;
        item.Description     = string.IsNullOrWhiteSpace(dto.Description) ? null : dto.Description.Trim();
        item.Location        = await LocationNameAsync(dto.Location);
        item.LocationRequired = dto.LocationRequired;
        // A typed or scanned code comes first
        item.SKU             = string.IsNullOrWhiteSpace(dto.SKU) ? await OwnNumberAsync(dto.NumberTemplateId, notSavedYet) : dto.SKU.Trim();
        item.MinimumQuantity = dto.MinimumQuantity;
        item.ScanWarning        = string.IsNullOrWhiteSpace(dto.ScanWarning) ? null : dto.ScanWarning.Trim();
        item.CategoryId         = dto.CategoryId;
        item.ExpiryDate         = dto.ExpiryDate;
        item.SelectedMetadataId = dto.SelectedMetadataId;
        item.CreatedByUserId    = userId;
        item.CreatedAt       = DateTime.UtcNow;
        item.UpdatedAt       = DateTime.UtcNow;

        if (dto.Tags is { Count: > 0 })
            item.Tags = await _tagRepository.GetOrCreateByNamesAsync(dto.Tags);

        var created = await _inventoryRepository.CreateAsync(item);

        await _activityLogRepository.CreateAsync(new ActivityLog
        {
            UserId = userId, Username = username,
            Action = "Created", EntityType = "InventoryItem", EntityId = created.Id,
            Details = $"Created {dto.ItemType} item '{created.Name}'"
        });

        Webhook("item.created", new { item = ItemPayload(created), actor = username });
        return MapToDto(created);
    });

    private async Task<string?> OwnNumberAsync(int? templateId, IReadOnlyCollection<string> notSavedYet) =>
        templateId is null ? null : (await _numbers.TakeManyAsync(templateId, NumberKind.Item, 1, notSavedYet)).FirstOrDefault();

    public Task SetItemPublicAsync(int id, bool isPublic) => _stock.RunAsync(async () =>
    {
        var item = await _inventoryRepository.GetByIdAsync(id)
            ?? throw new KeyNotFoundException($"Inventory item {id} not found.");
        item.IsPublic  = isPublic;
        item.UpdatedAt = DateTime.UtcNow;
        await _inventoryRepository.UpdateAsync(item);
    });

    internal static InventoryItemDto MapToDto(InventoryItem item)
    {
        var (itemType, checkedOut, lost) = item switch
        {
            ReusableItem r  => (ItemType.Reusable,   r.CheckedOutCount, r.LostCount),
            KitItem         => (ItemType.Kit,         0,                 0),
            ConsumableItem  => (ItemType.Consumable,  0,                 0),
            _               => throw new InvalidOperationException($"Unknown item type: {item.GetType().Name}")
        };

        var (allowPartial, buildable, components) = KitFields(item);

        return new InventoryItemDto(
            item.Id, item.Name, item.Quantity, item.AvailableQuantity,
            item.Description, item.Location, item.SKU, item.MinimumQuantity,
            itemType, checkedOut, lost, item.IsLowStock,
            item.ScanWarning, item.CreatedAt, item.UpdatedAt,
            item.CategoryId, item.Category?.Name, item.ExpiryDate,
            item.IsPublic, item.Category?.Color,
            item.Tags.OrderBy(t => t.Name).Select(t => new TagDto(t.Id, t.Name)).ToList(),
            item.SelectedMetadata?.ImageUrl, item.SelectedMetadata?.Brand, item.SelectedMetadata?.Category, item.SelectedMetadata?.Description,
            AllowPartial: allowPartial, BuildableQuantity: buildable, Components: components,
            LocationRequired: item.LocationRequired
        );
    }

    // Maps a kit's member lines (with each member's standalone availability) for the DTO layer.
    // Returns defaults for non-kit items.
    internal static (bool AllowPartial, int Buildable, IReadOnlyList<KitComponentDto>? Components) KitFields(InventoryItem item)
    {
        if (item is not KitItem kit) return (false, 0, null);

        var components = kit.Components
            .OrderBy(c => c.ComponentItem?.Name)
            .Select(c => new KitComponentDto(
                c.ComponentItemId,
                c.ComponentItem?.Name ?? T("Unknown"),
                c.ComponentItem?.SKU,
                ComponentItemType(c.ComponentItem),
                c.Quantity,
                c.ComponentItem?.AvailableQuantity ?? 0))
            .ToList();

        return (kit.AllowPartial, kit.AvailableQuantity, components);
    }

    private static ItemType ComponentItemType(InventoryItem? item) => item switch
    {
        ReusableItem => ItemType.Reusable,
        KitItem      => ItemType.Kit,
        _            => ItemType.Consumable
    };

    public async Task<int> CountItemsWithoutLocationAsync(int categoryId)
        => (await _inventoryRepository.GetAllAsync()).Count(i =>
            i is not KitItem && i.CategoryId == categoryId && string.IsNullOrWhiteSpace(i.Location));

    public Task SetItemLocationAsync(int itemId, string? location, int userId, string username) => _stock.RunAsync(async () =>
    {
        var item = await _inventoryRepository.GetByIdAsync(itemId)
            ?? throw new KeyNotFoundException(T("Item {0} not found.", itemId));

        await EnsureLocationAsync(item, location, item.CategoryId, item.LocationRequired);

        var oldLocation = item.Location;
        item.Location  = await LocationNameAsync(location, oldLocation);
        if (item.Location == oldLocation) return;
        item.UpdatedAt = DateTime.UtcNow;
        await _inventoryRepository.UpdateAsync(item);

        await _activityLogRepository.CreateAsync(new ActivityLog
        {
            UserId = userId, Username = username,
            Action = "LocationChanged", EntityType = "InventoryItem", EntityId = itemId,
            Details = $"'{item.Name}' location changed from '{oldLocation ?? "none"}' to '{item.Location ?? "none"}'"
        });
    });

    public Task SetItemCategoryAsync(int itemId, int? categoryId, int userId, string username) => _stock.RunAsync(async () =>
    {
        var item = await _inventoryRepository.GetByIdAsync(itemId)
            ?? throw new KeyNotFoundException(T("Item {0} not found.", itemId));

        await EnsureLocationAsync(item, item.Location, categoryId, item.LocationRequired);

        var oldName = item.Category?.Name ?? "none";
        item.CategoryId = categoryId;
        item.UpdatedAt  = DateTime.UtcNow;
        await _inventoryRepository.UpdateAsync(item);

        var newName = categoryId.HasValue
            ? (await _categoryRepository.GetByIdAsync(categoryId.Value))?.Name ?? categoryId.ToString()
            : "none";

        await _activityLogRepository.CreateAsync(new ActivityLog
        {
            UserId = userId, Username = username,
            Action = "CategoryChanged", EntityType = "InventoryItem", EntityId = itemId,
            Details = $"'{item.Name}' category changed from '{oldName}' to '{newName}'"
        });
    });

    public Task SetItemTagAsync(int itemId, int tagId, bool assigned, int userId, string username) => _stock.RunAsync(async () =>
    {
        var item = await _inventoryRepository.GetByIdAsync(itemId)
            ?? throw new KeyNotFoundException(T("Item {0} not found.", itemId));

        var ids = item.Tags.Select(t => t.Id).ToHashSet();
        if (assigned) ids.Add(tagId);
        else ids.Remove(tagId);

        await _inventoryRepository.SetTagsAsync(itemId, ids);

        var tagName = (await _tagRepository.GetByIdAsync(tagId))?.Name ?? tagId.ToString();
        await _activityLogRepository.CreateAsync(new ActivityLog
        {
            UserId = userId, Username = username,
            Action = assigned ? "TagAdded" : "TagRemoved", EntityType = "InventoryItem", EntityId = itemId,
            Details = $"'{item.Name}' tag '{tagName}' {(assigned ? "added" : "removed")}"
        });
    });

    public async Task<(int Imported, int Failed, IReadOnlyList<string> Errors)> ImportFromCsvAsync(
        Stream csvStream, int userId, string username, bool giveNumbers = false)
    {
        var errors = new List<string>();
        int imported = 0, failed = 0;

        var categories = (await _categoryRepository.GetAllAsync()).ToList();

        using var reader = new System.IO.StreamReader(csvStream);
        var header = await reader.ReadLineAsync();
        if (header is null) return (0, 0, errors);

        var lines = new List<string>();
        for (string? read; (read = await reader.ReadLineAsync()) is not null; ) lines.Add(read);

        // A SKU in a later row must not be given to an earlier row without one
        var skusInFile = giveNumbers
            ? lines.Select(ParseCsvLine).Where(c => c.Length > 4 && !string.IsNullOrWhiteSpace(c[4])).Select(c => c[4].Trim())
                .ToHashSet(StringComparer.OrdinalIgnoreCase)
            : [];

        int lineNum = 1;
        foreach (var line in lines)
        {
            lineNum++;
            if (string.IsNullOrWhiteSpace(line)) continue;

            var cols = ParseCsvLine(line);
            if (cols.Length < 2)
            {
                errors.Add(T("Row {0}: too few columns.", lineNum));
                failed++;
                continue;
            }

            var typeStr  = cols.Length > 0 ? cols[0].Trim() : "";
            var name     = cols.Length > 1 ? cols[1].Trim() : "";
            var qtyStr   = cols.Length > 2 ? cols[2].Trim() : "0";
            var minStr   = cols.Length > 3 ? cols[3].Trim() : "0";
            var sku        = cols.Length > 4 ? cols[4].Trim() : null;
            var location   = cols.Length > 5 ? cols[5].Trim() : null;
            var catName    = cols.Length > 6 ? cols[6].Trim() : null;
            var expiryStr  = cols.Length > 7 ? cols[7].Trim() : null;
            var desc       = cols.Length > 8 ? cols[8].Trim() : null;
            var warning    = cols.Length > 9 ? cols[9].Trim() : null;
            var tagsStr    = cols.Length > 10 ? cols[10].Trim() : null;

            var tagNames = string.IsNullOrWhiteSpace(tagsStr)
                ? new List<string>()
                : tagsStr.Split(new[] { ';', ',' }, StringSplitOptions.RemoveEmptyEntries | StringSplitOptions.TrimEntries).ToList();

            if (string.IsNullOrWhiteSpace(name))
            {
                errors.Add(T("Row {0}: Name is required.", lineNum));
                failed++;
                continue;
            }

            ItemType itemType;
            if (string.Equals(typeStr, "Reusable", StringComparison.OrdinalIgnoreCase))
                itemType = ItemType.Reusable;
            else if (string.Equals(typeStr, "Consumable", StringComparison.OrdinalIgnoreCase))
                itemType = ItemType.Consumable;
            else if (string.Equals(typeStr, "Kit", StringComparison.OrdinalIgnoreCase))
            {
                errors.Add(T("Row {0}: Kits can't be imported from CSV; build them in the app.", lineNum));
                failed++;
                continue;
            }
            else
            {
                errors.Add(T("Row {0}: Type must be 'Reusable' or 'Consumable' (got '{1}').", lineNum, typeStr));
                failed++;
                continue;
            }

            if (!int.TryParse(qtyStr, out var qty) || qty < 0)
            {
                errors.Add(T("Row {0}: Quantity must be a non-negative integer.", lineNum));
                failed++;
                continue;
            }

            int.TryParse(minStr, out var minQty);

            var expiryDate = DateInput.Parse(expiryStr);
            if (!string.IsNullOrWhiteSpace(expiryStr) && expiryDate is null)
            {
                errors.Add(T("Row {0}: ExpiryDate must look like 2026-12-31 (got '{1}').", lineNum, expiryStr));
                failed++;
                continue;
            }

            // Resolve category by name, creating it if needed
            int? categoryId = null, numberTemplateId = null;
            if (!string.IsNullOrWhiteSpace(catName))
            {
                var cat = categories.FirstOrDefault(c =>
                    string.Equals(c.Name, catName, StringComparison.OrdinalIgnoreCase));
                if (cat is null)
                {
                    cat = await _categoryRepository.CreateAsync(new Category { Name = catName });
                    categories.Add(cat);
                }
                categoryId = cat.Id;
                // Rows without a SKU get the next number of the template of their category
                if (giveNumbers) numberTemplateId = cat.NumberTemplateId;
            }

            try
            {
                await CreateItemAsync(new CreateInventoryItemDto(
                    name, qty, string.IsNullOrWhiteSpace(desc) ? null : desc,
                    string.IsNullOrWhiteSpace(location) ? null : location,
                    string.IsNullOrWhiteSpace(sku) ? null : sku,
                    minQty, itemType,
                    string.IsNullOrWhiteSpace(warning) ? null : warning,
                    categoryId, expiryDate, null, tagNames, NumberTemplateId: numberTemplateId), userId, username, skusInFile);
                imported++;
            }
            catch (Exception ex)
            {
                errors.Add(T("Row {0}: {1}", lineNum, ex.Message));
                failed++;
            }
        }

        return (imported, failed, errors);
    }

    private static string[] ParseCsvLine(string line)
    {
        var fields = new List<string>();
        int i = 0;
        while (i < line.Length)
        {
            if (line[i] == '"')
            {
                i++;
                var sb = new StringBuilder();
                while (i < line.Length)
                {
                    if (line[i] == '"')
                    {
                        i++;
                        if (i < line.Length && line[i] == '"') { sb.Append('"'); i++; }
                        else break;
                    }
                    else { sb.Append(line[i]); i++; }
                }
                fields.Add(sb.ToString());
                if (i < line.Length && line[i] == ',') i++;
            }
            else
            {
                int start = i;
                while (i < line.Length && line[i] != ',') i++;
                fields.Add(line[start..i]);
                if (i < line.Length) i++;
            }
        }
        // The export puts an apostrophe before a cell a spreadsheet would run (server/src/lib/csv.ts guarded)
        return fields.Select(f => f.Length > 1 && f[0] == '\'' && "=+-@\t\r\n＝＋－＠".Contains(f[1]) ? f[1..] : f).ToArray();
    }
}
