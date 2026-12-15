namespace InventoryStore.Domain.Entities;

public class Category
{
    public int Id { get; set; }
    public string Name { get; set; } = string.Empty;
    public string? Color { get; set; }
    public bool LocationRequired { get; set; }
    // The template for the SKUs of its items, if the number templates module is used
    public int? NumberTemplateId { get; set; }
}
