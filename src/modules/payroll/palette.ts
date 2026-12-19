import { Banknote, Calculator, ReceiptText, Wallet } from "lucide-react";
import type { PaletteAction } from "@/platform/palette";

/** Module "payroll" command palette actions (client-safe). Owner: PAYROLL. */
export const paletteActions: PaletteAction[] = [
  { id: "payroll.my-salary", label: "Open my salary slips", group: "Salary", icon: Wallet, href: "/my/salary", permission: "salary.self", keywords: ["payslip", "slip", "pay", "transfer"] },
  { id: "payroll.runs", label: "Payroll runs", group: "Payroll", icon: Banknote, href: "/payroll", permission: "payroll.prepare", keywords: ["salary", "run", "remittance"] },
  { id: "payroll.new-run", label: "Start a payroll month", group: "Payroll", icon: Calculator, href: "/payroll?new=1", permission: "payroll.prepare", keywords: ["draft", "month"] },
  { id: "payroll.settings", label: "Payroll settings", group: "Payroll", href: "/payroll/settings", permission: "payroll.prepare", keywords: ["salary slip layout", "signature", "stamp", "pay lines", "earnings", "deductions"] },
  { id: "payroll.compensation", label: "Employee compensation", group: "Payroll", icon: ReceiptText, href: "/payroll/compensation", permission: "compensation.view", keywords: ["salary", "raise", "pay"] },
];
