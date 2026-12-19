import type { EmployeeFormValues } from "./components/employee-form";

/** Blank employee form values (callable from server pages; the form itself is a client component). */
export const emptyEmployee = (defaults: { timezone: string; today: string; country?: string }): EmployeeFormValues => ({
  firstName: "",
  lastName: "",
  workName: "",
  workEmail: "",
  personalEmail: "",
  phone: "",
  designation: "",
  department: "",
  employmentType: "full_time",
  workLocation: "remote",
  city: "",
  country: defaults.country ?? "",
  dateOfJoining: defaults.today,
  dateOfBirth: "",
  timezone: defaults.timezone,
  reportingManagerId: "",
  address: "",
  emergencyContactName: "",
  emergencyContactPhone: "",
  emergencyContactRelation: "",
  bio: "",
  pronouns: "",
});
