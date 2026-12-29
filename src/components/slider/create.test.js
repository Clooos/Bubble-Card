import { afterEach, beforeEach, describe, expect, jest, test } from '@jest/globals';

const updateEntity = jest.fn();

jest.unstable_mockModule('./styles.css', () => ({ default: '' }));
jest.unstable_mockModule('./index.js', () => ({ defaultOptions: {} }));
jest.unstable_mockModule('../../tools/utils.js', () => ({
    createElement: (tag, classNames) => new Element(classNames),
    getAttribute: (context, name, entity) => context._hass.states[entity].attributes[name],
    getState: (context, entity) => context._hass.states[entity].state,
    isEntityType: (context, type) => context.config.entity.startsWith(`${type}.`),
    isStateOn: (context, entity) => context._hass.states[entity].state === 'on',
    formatNumericValue: (value, precision, unit) => `${value}${unit}`,
    getTemperatureUnit: () => '°C',
    isDocumentRTL: () => false,
    forwardHaptic: jest.fn(),
    throttle: (fn) => fn,
}));
jest.unstable_mockModule('./changes.js', () => ({
    // The fill follows the finger on a slider 100px wide.
    onSliderChange: (context, x) => {
        context.elements.rangeFill.style.transform = `translateX(${x}%)`;
        return x;
    },
    updateEntity,
    updateSlider: jest.fn(),
}));

const { createSliderStructure } = await import('./create.js');

class Target {
    constructor() {
        this.listeners = [];
    }
    addEventListener(type, handler) {
        this.listeners.push({ type, handler });
    }
    removeEventListener(type, handler) {
        this.listeners = this.listeners.filter((entry) => entry.type !== type || entry.handler !== handler);
    }
    dispatch(event) {
        this.listeners.filter((entry) => entry.type === event.type).forEach((entry) => entry.handler(event));
    }
}

class Element extends Target {
    constructor(classNames = '') {
        super();
        const classes = new Set(classNames.split(' ').filter(Boolean));
        this.classList = {
            add: (name) => classes.add(name),
            remove: (name) => classes.delete(name),
            contains: (name) => classes.has(name),
        };
        this.style = { setProperty: jest.fn(), removeProperty: jest.fn() };
    }
    appendChild() {}
    contains() { return false; }
    closest() { return null; }
    getBoundingClientRect() { return { left: 0, top: 0, width: 100, height: 50 }; }
}

describe('cancelled slider drag', () => {
    const originals = { window: globalThis.window, document: globalThis.document };
    let target;
    let context;

    function pointer(type, x, y) {
        const event = {
            type, pageX: x, pageY: y, clientX: x, clientY: y, target, cancelable: true,
            preventDefault: jest.fn(), stopPropagation: jest.fn(), stopImmediatePropagation: jest.fn(),
        };
        target.dispatch(event);
        window.dispatch(event);
    }

    function create(config = {}, options = { holdToSlide: true }) {
        target = new Element();
        context = {
            config: { entity: 'light.test', ...config },
            _hass: { states: { 'light.test': { entity_id: 'light.test', state: 'on', attributes: { brightness: 51, hs_color: [72, 100] } } } },
            elements: {},
        };
        createSliderStructure(context, { targetElement: target, ...options });
    }

    function hold(x, y) {
        pointer('pointerdown', x, y);
        jest.advanceTimersByTime(200);
    }

    const fill = () => context.elements.rangeFill.style.transform;
    const value = () => context.elements.rangeValue.textContent;
    const valueIsVisible = () => context.elements.rangeValue.classList.contains('is-visible');
    const swallowsClicks = () => target.listeners.some((entry) => entry.type === 'click');

    beforeEach(() => {
        jest.useFakeTimers();
        globalThis.window = new Target();
        globalThis.document = new Target();
        updateEntity.mockClear();
    });

    afterEach(() => {
        jest.useRealTimers();
        Object.assign(globalThis, originals);
    });

    test('a held slider that turns into a scroll leaves nothing behind', () => {
        create();
        hold(50, 10);
        expect(valueIsVisible()).toBe(true);
        expect(fill()).toBe('translateX(50%)');

        pointer('pointermove', 51, 30);

        expect(context.dragging).toBe(false);
        expect(window.isScrolling).toBe(false);
        expect(target.classList.contains('is-dragging')).toBe(false);
        expect(target.classList.contains('is-touching')).toBe(false);
        expect(valueIsVisible()).toBe(false);
        expect(fill()).toBe('translateX(20%)');

        pointer('pointerup', 51, 30);
        expect(updateEntity).not.toHaveBeenCalled();
    });

    test('the click that ends it is swallowed, the next one is not', () => {
        create();
        hold(50, 10);
        pointer('pointermove', 51, 30);
        jest.advanceTimersByTime(500);
        pointer('pointerup', 51, 30);
        expect(swallowsClicks()).toBe(true);

        pointer('pointerdown', 50, 10);
        expect(swallowsClicks()).toBe(false);
    });

    test('the next drag works as usual', () => {
        create();
        hold(50, 10);
        pointer('pointermove', 51, 30);
        pointer('pointerup', 51, 30);

        hold(50, 10);
        pointer('pointermove', 70, 10);
        expect(valueIsVisible()).toBe(true);
        pointer('pointerup', 70, 10);

        expect(valueIsVisible()).toBe(false);
        expect(updateEntity).toHaveBeenCalledTimes(1);
        expect(updateEntity).toHaveBeenCalledWith(context, 70);
    });

    test('a tap to slide gesture that turns into a scroll puts the fill back', () => {
        create({ tap_to_slide: true });
        pointer('pointerdown', 50, 10);
        pointer('pointermove', 51, 15);
        expect(fill()).toBe('translateX(51%)');

        pointer('pointermove', 51, 30);
        pointer('pointerup', 51, 30);

        expect(context.dragging).toBe(false);
        expect(fill()).toBe('translateX(20%)');
        expect(updateEntity).not.toHaveBeenCalled();
    });

    test('the cursor of a color slider goes back too', () => {
        create({ light_slider_type: 'hue' });
        hold(50, 10);
        pointer('pointermove', 53, 10);
        expect(context.elements.colorCursor.style.left).toBe('53%');

        pointer('pointermove', 53, 30);

        expect(context.elements.colorCursor.style.left).toBe('20%');
    });

    test('an interrupted drag goes back to the value of the entity', () => {
        create();
        hold(50, 10);
        pointer('pointermove', 70, 10);
        expect(value()).toBe('70%');

        jest.advanceTimersByTime(200);
        window.dispatch({ type: 'blur' });
        jest.advanceTimersByTime(1);

        expect(context.dragging).toBe(false);
        expect(swallowsClicks()).toBe(false);
        expect(valueIsVisible()).toBe(false);
        expect(value()).toBe('20%');
        expect(fill()).toBe('translateX(20%)');
        expect(updateEntity).not.toHaveBeenCalled();
    });

    test('an inverted slider goes back to the right side', () => {
        create({ invert_slider_value: true });
        hold(50, 10);
        jest.advanceTimersByTime(200);
        window.dispatch({ type: 'blur' });

        expect(fill()).toBe('translateX(80%)');
    });

    test('a value that is always displayed stays after an interrupted drag', () => {
        create({}, { holdToSlide: true, withValueDisplay: true, persistentValueDisplay: true });
        hold(50, 10);
        jest.advanceTimersByTime(200);
        window.dispatch({ type: 'blur' });

        expect(valueIsVisible()).toBe(true);
        expect(value()).toBe('20%');
    });
});
