using InventoryStore.Domain.Enums;

namespace InventoryStore.Domain.Entities;

/// <summary>Gives customer numbers or SKUs one after the other: "K-" with 99 and 4 digits gives K-0099, then K-0100.</summary>
public class NumberTemplate
{
    public int Id { get; set; }
    public NumberKind Kind { get; set; }
    public string Prefix { get; set; } = "";
    public long NextNumber { get; set; }
    // Leading zeros fill the number up to this length
    public int Digits { get; set; }
}
