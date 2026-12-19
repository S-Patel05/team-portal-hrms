/** Plain words for where a cash-book line came from (client-safe). */
export const SOURCE_LABEL: Record<string, string> = {
  manual: "Recorded here",
  expense: "From Expenses",
  invoice_payment: "Invoice payment",
  bill_payment: "Bill payment",
  payroll_remittance: "Payroll remittance",
  payroll_remittance_fee: "Payroll wire fee",
  payroll_disbursement: "Salaries paid",
  statement: "From a bank statement",
};
