import type { DocusignSignerAuthentication } from './internalState';

// Phone entries pass through as E.164 strings; the object form is re-keyed
// to the backend's snake_case.
export const signerAuthenticationPayload = (
  authentication: DocusignSignerAuthentication
) => ({
  method: authentication.method,
  phone_numbers: authentication.phoneNumbers?.map((phone) =>
    typeof phone === 'string'
      ? phone
      : { country_code: phone.countryCode, number: phone.number }
  ),
  access_code: authentication.accessCode,
  add_access_code_to_email: authentication.addAccessCodeToEmail,
  recipient_may_provide_number: authentication.recipientMayProvideNumber,
  workflow_id: authentication.workflowId
});
