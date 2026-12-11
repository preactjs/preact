import { createElement, useId } from 'preact/compat';
import { createRoot, hydrateRoot } from 'preact/compat/client';
import { setupScratch, teardown } from '../../../test/_util/helpers';

describe('compat client', () => {
	/** @type {HTMLDivElement} */
	let scratch;

	const Id = () => <span>{useId()}</span>;

	beforeEach(() => {
		scratch = setupScratch();
	});

	afterEach(() => {
		teardown(scratch);
	});

	it('should prefix ids with createRoot identifierPrefix', () => {
		const root = createRoot(scratch, { identifierPrefix: 'a-' });
		root.render(<Id />);
		expect(scratch.innerHTML).to.equal('<span>a-P0-0</span>');
	});

	it('should hydrate and keep rendering with hydrateRoot identifierPrefix', () => {
		scratch.innerHTML = '<span>a-P0-0</span>';
		const root = hydrateRoot(scratch, <Id />, { identifierPrefix: 'a-' });
		expect(scratch.innerHTML).to.equal('<span>a-P0-0</span>');

		root.render(
			<div>
				<Id />
			</div>
		);
		expect(scratch.innerHTML).to.equal('<div><span>a-P0-1</span></div>');
	});
});
