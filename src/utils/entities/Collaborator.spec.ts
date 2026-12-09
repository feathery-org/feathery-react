import Collaborator from './Collaborator';

describe('Collaborator email', () => {
  it('prefers the task holder, then a single direct invitee', () => {
    const cases: [string | null, string[], string | null][] = [
      ['holder@x.io', ['invitee@x.io'], 'holder@x.io'],
      [null, ['invitee@x.io'], 'invitee@x.io'],
      [null, ['a@x.io', 'b@x.io'], null],
      [null, [], null]
    ];
    cases.forEach(([holder, invited, expected]) => {
      const collaborator = new Collaborator(
        'Role',
        0,
        'all',
        [],
        holder,
        invited
      );
      expect(collaborator.email).toBe(expected);
      expect(collaborator.assignedToEmail).toBe(holder);
      expect(collaborator.invitedEmails).toEqual(invited);
    });
  });

  it('defaults to no emails for older sessions', () => {
    const collaborator = new Collaborator('Role', 0, 'all', []);
    expect(collaborator.email).toBeNull();
    expect(collaborator.invitedEmails).toEqual([]);
  });
});
