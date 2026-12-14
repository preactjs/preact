import { options, Fragment } from 'preact';

/**
 * Get human readable name of the component/dom node
 *
 * @param {import('./internal').VNode} vnode
 * @returns {string}
 */
export function getDisplayName(vnode) {
	if (vnode.type === Fragment) {
		return 'Fragment';
	} else if (typeof vnode.type == 'function') {
		return vnode.type.displayName || vnode.type.name;
	} else if (typeof vnode.type == 'string') {
		return vnode.type;
	}

	return '#text';
}

/**
 * Used to keep track of the currently rendered `vnode` and print it
 * in debug messages.
 */
let renderStack = [];

/**
 * Keep track of the current owners. An owner describes a component
 * which was responsible to render a specific `vnode`. This exclude
 * children that are passed via `props.children`, because they belong
 * to the parent owner.
 *
 * ```jsx
 * const Foo = props => <div>{props.children}</div> // div's owner is Foo
 * const Bar = props => {
 *   return (
 *     <Foo><span /></Foo> // Foo's owner is Bar, span's owner is Bar
 *   )
 * }
 * ```
 *
 * Note: A `vnode` may be hoisted to the root scope due to compiler
 * optimizations. In these cases the owner will be different.
 */
let ownerStack = [];

// Children can outlive a render. Keep only the stack frames they share,
// since a reference to the owner vnode would retain its entire subtree.
const ownerMap = new WeakMap();

/**
 * The stack lengths from before each component `vnode` that is still being
 * diffed. Restoring them afterwards, rather than popping, keeps the stacks
 * right when a descendant threw or the component didn't render.
 * @type {WeakMap<import('./internal').VNode, [number, number]>}
 */
const stackLevels = new WeakMap();

/**
 * Get the currently rendered `vnode`
 * @returns {import('./internal').VNode | null}
 */
export function getCurrentVNode() {
	return renderStack.length > 0 ? renderStack[renderStack.length - 1] : null;
}

/**
 * If the user doesn't have `@babel/plugin-transform-react-jsx-source`
 * somewhere in his tool chain we can't print the filename and source
 * location of a component. In that case we just omit that, but we'll
 * print a helpful message to the console, notifying the user of it.
 */
let showJsxSourcePluginWarning = true;

/**
 * Check if a `vnode` is a possible owner.
 * @param {import('./internal').VNode} vnode
 */
function isPossibleOwner(vnode) {
	return typeof vnode.type == 'function' && vnode.type != Fragment;
}

/**
 * Return the component stack that was captured up to this point.
 * @param {import('./internal').VNode} vnode
 * @returns {string}
 */
export function getOwnerStack(vnode) {
	const stack = [vnode];
	for (let owner = ownerMap.get(vnode); owner; owner = owner.parent) {
		stack.push(owner);
	}

	return stack.reduce((acc, owner) => {
		acc += `  in ${getDisplayName(owner)}`;

		const source = owner.__source;
		if (source) {
			acc += ` (at ${source.fileName}:${source.lineNumber})`;
		} else if (showJsxSourcePluginWarning) {
			console.warn(
				'Add @babel/plugin-transform-react-jsx-source to get a more detailed component stack. Note that you should not add it to production builds of your App for bundle size reasons.'
			);
		}
		showJsxSourcePluginWarning = false;

		return (acc += '\n');
	}, '');
}

/**
 * Setup code to capture the component trace while rendering. Note that
 * we cannot simply traverse `vnode._parent` upwards, because we have some
 * debug messages for `this.setState` where the `vnode` is `undefined`.
 */
export function setupComponentStack() {
	let oldDiff = options._diff;
	let oldDiffed = options.diffed;
	let oldVNode = options.vnode;
	let oldRender = options._render;
	let oldCatchError = options._catchError;

	/**
	 * @param {[number, number]} level
	 * @param {number} renderLength
	 * @param {number} ownerLength
	 */
	const restore = (level, renderLength, ownerLength) => {
		renderStack.length = Math.min(renderStack.length, level[0] + renderLength);
		ownerStack.length = Math.min(ownerStack.length, level[1] + ownerLength);
	};

	options.diffed = vnode => {
		const level = stackLevels.get(vnode);
		if (level) {
			stackLevels.delete(vnode);
			restore(level, 0, 0);
		}
		if (oldDiffed) oldDiffed(vnode);
	};

	options._diff = vnode => {
		if (typeof vnode.type == 'function') {
			stackLevels.set(vnode, [renderStack.length, ownerStack.length]);
			if (vnode.type != Fragment) renderStack.push(vnode);
		}
		if (oldDiff) oldDiff(vnode);
	};

	options._catchError = (error, vnode, oldVNode, errorInfo) => {
		// Errors from commits and effects arrive for components that aren't
		// being diffed, and leave the stacks alone.
		const level = stackLevels.get(vnode);
		if (level) {
			// Drop what the components below `vnode` pushed before throwing.
			restore(
				level,
				+(renderStack[level[0]] == vnode),
				+(ownerStack[level[1]]?.vnode == vnode)
			);
		}
		try {
			oldCatchError(error, vnode, oldVNode, errorInfo);
		} catch (e) {
			// The error escapes `vnode` too, so its `diffed` won't run.
			if (level) {
				stackLevels.delete(vnode);
				restore(level, 0, 0);
			}
			throw e;
		}
	};

	options.vnode = vnode => {
		const owner = ownerStack[ownerStack.length - 1];
		if (owner) ownerMap.set(vnode, owner.frame);
		if (oldVNode) oldVNode(vnode);
	};

	options._render = vnode => {
		if (isPossibleOwner(vnode)) {
			ownerStack.push({
				vnode,
				frame: {
					type: vnode.type,
					__source: vnode.__source,
					parent: ownerMap.get(vnode)
				}
			});
		}

		if (oldRender) oldRender(vnode);
	};
}

/**
 * Return the owner stack captured for the current render, or null when unavailable.
 * @returns {string | null}
 */
export function captureOwnerStack() {
	const vnode = getCurrentVNode();
	return vnode ? getOwnerStack(vnode) : null;
}
