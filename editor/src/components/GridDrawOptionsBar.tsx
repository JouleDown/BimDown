import { useSyncExternalStore } from 'react';
import { useTranslation } from 'react-i18next';
import { useEditorState } from '../state/EditorContext.tsx';
import { TextInput } from './TextInput.tsx';
import OptionsBar, { BarSelect, BOX, type BarItem, type Place } from './OptionsBar.tsx';
import { useSnapItem } from './SnapSettingsPanel.tsx';
import { Icon } from './Icons.tsx';
import {
  GRID_DEFAULTS, getGridDrawOptions, nextGridLabel, setGridDrawOptions, subscribeGridDrawOptions, type GridLabelScheme,
} from '../tools/drawGridTool.ts';

/** Options bar of the grid tool: label sequence (by direction, numbers, letters) and the next label. */
export default function GridDrawOptionsBar() {
  const { t } = useTranslation();
  const state = useEditorState();
  const o = useSyncExternalStore(subscribeGridDrawOptions, getGridDrawOptions, getGridDrawOptions);
  const snap = useSnapItem();
  const names = state.grids.map(g => g.number);
  const preview = o.scheme === 'auto'
    ? `${nextGridLabel(names, 'numbers')} / ${nextGridLabel(names, 'letters')}`
    : nextGridLabel(names, o.scheme);
  const schemes: { value: GridLabelScheme; label: string }[] = [
    { value: 'auto', label: t('gridTool.scheme.auto') },
    { value: 'numbers', label: t('gridTool.scheme.numbers') },
    { value: 'letters', label: t('gridTool.scheme.letters') },
  ];
  const directions = [
    { value: 'vertical', label: t('gridTool.numbersOn.vertical') },
    { value: 'horizontal', label: t('gridTool.numbersOn.horizontal') },
  ];
  const items: BarItem[] = [
    { id: 'scheme', label: t('gridTool.labels'), short: t('gridTool.labels'), row: true, changed: o.scheme !== GRID_DEFAULTS.scheme, control: place => (
      <BarSelect place={place} value={o.scheme} options={schemes} testId="grid-scheme" title={t('gridTool.labels')} onChange={v => setGridDrawOptions({ scheme: v as GridLabelScheme })} />
    ) },
    { id: 'next', label: t('gridTool.next'), short: t('gridTool.next'), row: true, changed: !!o.next, control: () => (
      <TextInput className={`${BOX} w-16`} value={o.next} placeholder={preview} data-testid="grid-next" onCommit={next => setGridDrawOptions({ next })} />
    ) },
    ...(o.scheme === 'auto' ? [{ id: 'numbers_on', label: t('gridTool.numbersOn'), short: t('gridTool.numbersOn'), row: true, changed: o.numbersOn !== GRID_DEFAULTS.numbersOn, control: (place: Place) => (
      <BarSelect place={place} value={o.numbersOn} options={directions} testId="grid-numbers-on" title={t('gridTool.numbersOn')} onChange={v => setGridDrawOptions({ numbersOn: v as 'vertical' | 'horizontal' })} />
    ) }] : []),
    ...(snap ? [snap] : []),
  ];
  return <OptionsBar tool="grid" testId="grid-options" name={t('display.Grids')} icon={<Icon name="grid" width={20} height={20} />} items={items} />;
}
