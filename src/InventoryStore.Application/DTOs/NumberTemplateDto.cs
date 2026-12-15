using InventoryStore.Domain.Enums;

namespace InventoryStore.Application.DTOs;

// Next is the number the template gives now, numbers in use already skipped.
public record NumberTemplateDto(int Id, NumberKind Kind, string Prefix, string Next);
