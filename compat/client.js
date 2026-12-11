const { render, hydrate, unmountComponentAtNode } = require('preact/compat');

function createRoot(container, options) {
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

exports.createRoot = createRoot;

exports.hydrateRoot = function (container, children, options) {
	hydrate(children, container, undefined, options);
	return createRoot(container, options);
};
