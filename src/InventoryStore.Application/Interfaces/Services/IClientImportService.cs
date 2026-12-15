using InventoryStore.Application.DTOs;

namespace InventoryStore.Application.Interfaces.Services;

public interface IClientImportService
{
    /// <param name="numberTemplateId">Gives the rows without a customer number the next numbers of this template</param>
    Task<ClientImportResultDto> ImportAsync(TextReader csv, int? numberTemplateId = null);
}
