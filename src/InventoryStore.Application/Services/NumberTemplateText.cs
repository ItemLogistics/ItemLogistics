using System.Globalization;

namespace InventoryStore.Application.Services;

// A template is written as its next number. The digits at the end count, leading zeros stay: K-0099 is followed by K-0100.
public static class NumberTemplateText
{
    public const int MaximumLength = 40;
    private const int MaximumDigits = 15;

    // Throws InvalidOperationException with a text for the person who typed it.
    public static (string Prefix, long Number, int Digits) Parse(string? text)
    {
        text = text?.Trim() ?? "";
        if (text.Length == 0)
            throw new InvalidOperationException(T("Enter the next number, for example K-0001."));
        if (text.Length > MaximumLength)
            throw new InvalidOperationException(T("A template can be at most {0} characters long.", MaximumLength));

        var start = text.Length;
        while (start > 0 && char.IsAsciiDigit(text[start - 1])) start--;
        var digits = text.Length - start;
        if (digits == 0)
            throw new InvalidOperationException(T("A template ends with its next number, for example K-0001."));
        if (digits > MaximumDigits)
            throw new InvalidOperationException(T("The number at the end can have at most {0} digits.", MaximumDigits));

        return (text[..start], long.Parse(text[start..], CultureInfo.InvariantCulture), digits);
    }

    public static string Format(string prefix, long number, int digits) =>
        prefix + number.ToString(CultureInfo.InvariantCulture).PadLeft(digits, '0');
}
