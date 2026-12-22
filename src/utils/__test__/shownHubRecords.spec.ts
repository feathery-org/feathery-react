import {
  _clearShownHubRecords,
  isHostWrittenValue,
  isShownRecord,
  noteHostWrittenValues,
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

describe('the values a form’s host wrote into its fields', () => {
  afterEach(() => _clearShownHubRecords());

  it('knows a value by the form whose host wrote it', () => {
    noteHostWrittenValues('form', ['h1']);

    expect(isHostWrittenValue('form', 'h1')).toBe(true);
    expect(isHostWrittenValue('form', 'h2')).toBe(false);
    expect(isHostWrittenValue('other-form', 'h1')).toBe(false);
  });

  it('knows each member of a list the host wrote, and keeps earlier writes', () => {
    noteHostWrittenValues('form', ['h1']);
    noteHostWrittenValues('form', [['h2', 'h3'], 4, null]);

    expect(isHostWrittenValue('form', 'h1')).toBe(true);
    expect(isHostWrittenValue('form', 'h2')).toBe(true);
    expect(isHostWrittenValue('form', 'h3')).toBe(true);
  });

  it('is forgotten together with the shown records', () => {
    noteHostWrittenValues('form', ['h1']);

    _clearShownHubRecords();

    expect(isHostWrittenValue('form', 'h1')).toBe(false);
  });
});
