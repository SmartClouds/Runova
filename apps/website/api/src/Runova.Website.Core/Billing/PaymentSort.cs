using Runova.Website.Core.Paging;

namespace Runova.Website.Core.Billing;

/// <summary>The orders <c>GET /api/v1/payments</c> can sort by.</summary>
public enum PaymentSort
{
    /// <summary><c>-createdAt</c>, the default.</summary>
    Newest,

    /// <summary><c>createdAt</c>.</summary>
    Oldest,

    /// <summary><c>amountCents</c>, whatever the currency.</summary>
    Amount,

    /// <summary><c>-amountCents</c>.</summary>
    AmountDescending,

    /// <summary><c>email</c>: the payer's.</summary>
    Email,

    /// <summary><c>-email</c>.</summary>
    EmailDescending,
}

public static class PaymentSorts
{
    public static readonly SortValues<PaymentSort> Values = new(
        PaymentSort.Newest,
        ("-createdAt", PaymentSort.Newest),
        ("createdAt", PaymentSort.Oldest),
        ("amountCents", PaymentSort.Amount),
        ("-amountCents", PaymentSort.AmountDescending),
        ("email", PaymentSort.Email),
        ("-email", PaymentSort.EmailDescending));
}
