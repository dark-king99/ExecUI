import { z } from "zod";

// Ticked by the person signing up; which version they saw is recorded (lib/legal.js).
const acceptTerms = z.literal(true, { errorMap: () => ({ message: "Accept the Terms of Service to continue" }) });

// Shapes match the real auth endpoints (email + password + employee ID model).

export const loginSchema = z.object({
  email: z.string().email(),
  password: z.string().min(1).max(200),
  employeeId: z.string().min(1).max(50),
  // The app's 6-digit code, or one of the 12-character recovery codes.
  mfaCode: z.string().trim().regex(/^(\d{6}|[A-Za-z0-9]{4}-?[A-Za-z0-9]{4}-?[A-Za-z0-9]{4})$/, "must be a 6-digit code or a recovery code").optional(),
});

export const forgotPasswordSchema = z.object({ email: z.string().trim().email().max(254) });
export const resetPasswordSchema = z.object({
  token: z.string().min(20).max(200),
  password: z.string().min(8, "must be at least 8 characters").max(200),
});

export const enterpriseSignupSchema = z.object({
  company: z.string().min(2).max(120),
  email: z.string().email(),
  password: z.string().min(8).max(200),
  firstName: z.string().max(60).optional(),
  lastName: z.string().max(60).optional(),
  acceptTerms,
});

export const signupVerifySchema = z.object({
  email: z.string().email().max(254),
  code: z.string().min(6).max(12),
});

export const signupResendSchema = z.object({
  email: z.string().email().max(254),
});

export const employeeSignupSchema = z.object({
  enterpriseCode: z.string().min(4).max(20),
  employeeId: z.string().min(1).max(50),
  email: z.string().email(),
  password: z.string().min(8).max(200),
  acceptTerms,
});

export const changePasswordSchema = z.object({
  currentPassword: z.string().min(1).max(200),
  newPassword: z.string().min(8).max(200),
});

export const selectPlanSchema = z.object({
  plan: z.enum(["starter", "standard", "premium", "enterprise", "executive", "custom"]),
  customSolutions: z.array(z.string().max(60)).max(30).optional(),
  industry: z.string().max(40).optional(),
  // Executive's network tier — "office" (base) or "datacenter" (enterprise price).
  networkProfile: z.enum(["office", "datacenter"]).optional(),
  billingInterval: z.enum(["month", "year"]).optional(),
  customerInfo: z.object({
    email: z.string().email().optional(),
    name: z.string().trim().max(120).optional(),
    phone: z.string().trim().max(40).optional(),
  }).optional(),
  billingAddress: z.object({
    country: z.string().length(2).optional(),
    city: z.string().trim().max(100).optional(),
    state: z.string().trim().max(100).optional(),
    street: z.string().trim().max(200).optional(),
    zipcode: z.string().trim().max(20).optional(),
  }).optional(),
});

export const refundRequestSchema = z.object({
  reason: z.enum(["not_a_fit", "missing_features", "billing_issue", "technical_issue", "other"]),
  details: z.string().trim().min(20).max(2000),
});

export const refundRequestUpdateSchema = z.object({
  status: z.enum(["submitted", "under_review", "needs_information", "approved", "declined", "refunded"]),
  adminNote: z.string().trim().max(2000).optional(),
  providerRefundReference: z.string().trim().max(120).optional(),
});

export const inviteSchema = z.object({
  email: z.string().email(),
  firstName: z.string().min(1).max(60),
  lastName: z.string().min(1).max(60),
  employeeId: z.string().max(50).optional(),
  roleId: z.string().max(60).optional(),
  role: z.string().max(60).optional(),
  department: z.string().max(80).optional(),
  jobTitle: z.string().max(120).optional(),
  phone: z.string().max(40).optional(),
});
