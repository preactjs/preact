import { render, hydrate, unmountComponentAtNode } from 'preact/compat';

export function createRoot(container, options) {
	return {
		// eslint-disable-next-line
		render: function (children) {
			render(children, container, undefined, options);
		},
		// eslint-disable-next-line
		unmount: function () {
			unmountComponentAtNode(container);
		}
	};
}

export function hydrateRoot(container, children, options) {
	hydrate(children, container, undefined, options);
	return createRoot(container, options);
}

export default {
	createRoot,
	hydrateRoot
};
