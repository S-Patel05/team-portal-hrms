/** Outgoing email: driver resolution lives in `../env` (emailSettings), delivery here. */
export { deliverEmail, devSuppression, verifyEmailTransport, formatFrom, type DevSuppressionReason, type OutgoingEmail, type SendResult, type VerifyResult } from "./send";
export { closeSmtpTransport, setSmtpTransportForTesting, smtpTransportOptions, SMTP_POOL_LIMITS } from "./transport";
export { EmailDeliveryError, classifyEmailError, deliveryPauseMs, EMAIL_PAUSE_MS, type EmailErrorCode, type EmailErrorKind } from "./errors";
export { checkEmailCircuit, openEmailCircuit, closeEmailCircuit, peekEmailCircuit, type EmailCircuitCheck, type EmailCircuitState } from "./circuit";
export { normalizeAddress, isValidAddress, sanitizeHeaderText, sanitizeDisplayName, maskAddress } from "./address";
export { renderNotificationEmail, renderTestEmail, templateFor, stripAmounts, TEMPLATE_SPECS, type NotificationEmailInput, type RenderedEmail } from "./templates";
