import { describe, expect, jest, test } from '@jest/globals';

jest.unstable_mockModule('../../tools/utils.js', () => ({
    formatNumericValue: jest.fn(),
    getAttribute: jest.fn(),
    getTemperatureUnit: jest.fn(),
    isEntityType: jest.fn(),
    throttle: jest.fn(),
}));

const { getClimateColor } = await import('./helpers.js');

function colorFor(state) {
    return getClimateColor({
        config: { entity: 'climate.living_room' },
        _hass: { states: { 'climate.living_room': { state, attributes: {} } } },
    });
}

describe('climate card colour', () => {
    test('fan_only uses the variable name of Home Assistant', () => {
        expect(colorFor('fan_only')).toContain('var(--state-climate-fan_only-color,');
        // The Bubble Card override keeps its own name.
        expect(colorFor('fan_only')).toContain('var(--bubble-state-climate-fan-only-color,');
    });
});
