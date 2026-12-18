import { renderHook } from '@testing-library/react';
import { fieldValues } from '../../../../utils/init';
import { arrayColumnKey } from '../arrayTableSource';
import { use2dArrayTableSource } from '../use2dArrayTableSource';

const FIELD_KEY = 'table_data';
const TABLE_ID = 'table1';

const renderSource = (value: any) => {
  (fieldValues as any)[FIELD_KEY] = value;
  const updateFieldValues = jest.fn();
  const submitCustom = jest.fn();
  const { result } = renderHook(() =>
    use2dArrayTableSource({
      element: { id: TABLE_ID, properties: { array_field_key: FIELD_KEY } },
      updateFieldValues,
      submitCustom,
      onMutate: jest.fn(),
      dataVersion: 0,
      enabled: true
    })
  );
  return { result, updateFieldValues, submitCustom };
};

afterEach(() => {
  delete (fieldValues as any)[FIELD_KEY];
});

describe('use2dArrayTableSource row index guards', () => {
  const rows = () => [['Name'], ['Alice'], ['Bob']];

  it('never removes the header row for a negative index', () => {
    const { result, updateFieldValues, submitCustom } = renderSource(rows());
    result.current.handleDeleteRow(-1);
    result.current.handleSaveEdits([], [-1]);
    result.current.handleRemoveRowsLocal([-1]);

    expect(updateFieldValues).not.toHaveBeenCalled();
    expect(submitCustom).not.toHaveBeenCalled();
  });

  it('never writes into the header row for a negative index', () => {
    const { result, updateFieldValues } = renderSource(rows());
    result.current.handleCellEdit(arrayColumnKey(TABLE_ID, 0), -1, 'Oops');

    expect(updateFieldValues).not.toHaveBeenCalled();
  });

  it('still deletes a real data row', () => {
    const { result, submitCustom } = renderSource(rows());
    result.current.handleDeleteRow(0);

    expect(submitCustom).toHaveBeenCalledWith({
      [FIELD_KEY]: [['Name'], ['Bob']]
    });
  });
});

describe('use2dArrayTableSource with an empty header row', () => {
  it('offers no Add Row and adds nothing, since there are no columns', () => {
    const { result, updateFieldValues } = renderSource([[]]);

    expect(result.current.canAddRow).toBe(false);
    result.current.handleAddRow();
    result.current.handleInsertRow(0);
    expect(updateFieldValues).not.toHaveBeenCalled();
  });
});
