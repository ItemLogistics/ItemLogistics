namespace InventoryStore.Domain.Entities;

/// <summary>A shelf, a container or a room. Items refer to it by its name, the printed label by its id.</summary>
public class Location
{
    public int Id { get; set; }
    public string Name { get; set; } = "";
}
