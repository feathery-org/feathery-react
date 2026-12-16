import {
  _clearShownHubRecords,
  isShownRecord,
  publishShownRecords,
  shownLabel
} from '../shownHubRecords';

describe('the records a form has shown', () => {
  afterEach(() => _clearShownHubRecords());

  it('knows a record by the hub a table loaded it from', () => {
    publishShownRecords('form', 'households', 'hub-h', [
      { id: 'h1', label: 'Smith' }
    ]);
    expect(isShownRecord('form', 'hub-h', 'h1')).toBe(true);
    expect(shownLabel('form', 'hub-h', 'h1')).toBe('Smith');
    expect(isShownRecord('form', 'hub-other', 'h1')).toBe(false);
    expect(isShownRecord('other-form', 'hub-h', 'h1')).toBe(false);
  });

  it('replaces what a table showed when it loads again', () => {
    publishShownRecords('form', 'households', 'hub-h', [
      { id: 'h1', label: 'Smith' }
    ]);
    publishShownRecords('form', 'households', 'hub-h', [
      { id: 'h2', label: 'Jones' }
    ]);
    expect(isShownRecord('form', 'hub-h', 'h1')).toBe(false);
    expect(isShownRecord('form', 'hub-h', 'h2')).toBe(true);
  });

  it('keeps another table of the same hub apart', () => {
    publishShownRecords('form', 'a', 'hub-h', [{ id: 'h1', label: null }]);
    publishShownRecords('form', 'b', 'hub-h', []);
    expect(isShownRecord('form', 'hub-h', 'h1')).toBe(true);
    expect(shownLabel('form', 'hub-h', 'h1')).toBeNull();
  });
});
