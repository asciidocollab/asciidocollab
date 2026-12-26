import { memo } from 'react';
import { render } from '@testing-library/react';
import { RibbonChoiceProvider, useRibbonChoice } from '@/components/editor/ribbon/ribbon-choice';

test('a page that renders again does not draw the toolbar again', () => {
  const drawn = jest.fn();
  const Bar = memo(function Bar() {
    const [{ tab }] = useRibbonChoice();
    drawn(tab);
    return null;
  });
  const page = () => <RibbonChoiceProvider><Bar /></RibbonChoiceProvider>;
  const { rerender } = render(page());
  rerender(page());
  expect(drawn).toHaveBeenCalledTimes(1);
});
