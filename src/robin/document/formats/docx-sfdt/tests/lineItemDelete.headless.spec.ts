import { EngineLane, startEngineLane } from './headless/engineLane';

let lane: EngineLane;
beforeAll(async () => {
  lane = await startEngineLane();
}, 600000);
afterAll(async () => {
  await lane?.close();
});

const control = (tag: string, text: string) => ({
  contentControlProperties: { lockContentControl: true, lockContents: tag.includes('expr='), tag, title: tag.slice(0, 60), type: 'Text', color: '#00000000', hasPlaceHolderText: false, multiline: false, isTemporary: false },
  inlines: [{ text }]
});
const cell = (inlines: unknown[]) => ({ blocks: [{ inlines }], cellFormat: { preferredWidth: 200, preferredWidthType: 'Point', cellWidth: 200, columnSpan: 1, rowSpan: 1 } });
const row = (label: string, value: unknown) => ({ cells: [cell([{ text: label }]), cell([value])], rowFormat: { heightType: 'Auto', isHeader: false } });
const item = (name: string, amount: string) => row(name, control(`[[name=${name}Premium|type=currency]]`, amount));
const total = control('[[name=TotalPremium|type=currency|expr=sum(PackagePremium,PropertyPremium,UmbrellaPremium)]]', '$600.00');
const summary = JSON.stringify({
  sections: [
    {
      sectionFormat: { pageWidth: 612, pageHeight: 792, leftMargin: 72, rightMargin: 72, topMargin: 72, bottomMargin: 72 },
      blocks: [
        { inlines: [{ text: 'Premium Summary' }] },
        {
          contentControlProperties: { lockContentControl: false, lockContents: false, tag: '[[table=premiumSummary]]', title: '[[table=premiumSummary]]', type: 'RichText', color: '#00000000', hasPlaceHolderText: false, multiline: false, isTemporary: false },
          blocks: [{ rows: [row('Coverage', { text: 'Premium' }), item('Package', '$100.00'), item('Property', '$200.00'), item('Umbrella', '$300.00'), row('TOTAL', total)], grid: [200, 200], columnCount: 2 }]
        },
        { inlines: [{ text: '' }] }
      ],
      headersFooters: {}
    }
  ]
});
const totalText = async () => {
  const rows = JSON.parse(await lane.call<string>('serialize')).sections[0].blocks[1].blocks[0].rows;
  const value = rows[rows.length - 1].cells[1].blocks[0].inlines[0];
  return { tag: value.contentControlProperties?.tag, text: (value.inlines ?? [value]).map((i: any) => i.text).join('') };
};

it('a total stays live and drops a line item the person deletes from its table, and undo brings both back (Hilb 84c26567)', async () => {
  await lane.call('open', summary);
  expect(await totalText()).toEqual({ tag: total.contentControlProperties.tag, text: '$600.00' });

  await lane.call('userDeleteRow', '0;1;1;1;0;0');

  expect(await totalText()).toEqual({ tag: expect.stringContaining('expr=sum(PropertyPremium,UmbrellaPremium)'), text: '$500.00' });
  expect((await lane.call<any>('descriptor')).bindingErrors).toBeUndefined();

  await lane.call('pressInDocument', 'z');
  await lane.call('settled');

  expect(await totalText()).toEqual({ tag: total.contentControlProperties.tag, text: '$600.00' });
  expect(await lane.call<string>('serialize')).toContain('PackagePremium|type=currency');
});
