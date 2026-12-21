/**
 * Represents a Collaborator on a form.  Part of the SDK coding model.
 */

export default class Collaborator {
  _role = '';
  _orderNumber = 0; // the index of the collaborator in the list of collaborators
  _permission = ''; // custom/all
  _permssionFields: string[] = []; // fields for custom
  _assignedToEmail: string | null = null; // task holder, set by Tasks-page reassign or claim
  _invitedEmails: string[] = []; // emails invited directly to this role

  constructor(
    role: string,
    orderNumber: number,
    permission: string,
    permissionFields: string[],
    assignedToEmail: string | null = null,
    invitedEmails: string[] = []
  ) {
    this._role = role;
    this._orderNumber = orderNumber;
    this._permission = permission;
    this._permssionFields = permissionFields;
    this._assignedToEmail = assignedToEmail;
    this._invitedEmails = invitedEmails;
  }

  // all properties are read-only
  get role(): string {
    return this._role;
  }

  get orderNumber(): number {
    return this._orderNumber;
  }

  get permission(): string {
    return this._permission;
  }

  get permissionFields(): string[] {
    return [...this._permssionFields];
  }

  get assignedToEmail(): string | null {
    return this._assignedToEmail;
  }

  get invitedEmails(): string[] {
    return [...this._invitedEmails];
  }

  // Who the task is for: its holder, else its only direct invitee
  get email(): string | null {
    if (this._assignedToEmail) return this._assignedToEmail;
    return this._invitedEmails.length === 1 ? this._invitedEmails[0] : null;
  }
}
