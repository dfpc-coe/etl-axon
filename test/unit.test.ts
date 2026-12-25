import test from 'node:test';
import assert from 'node:assert';
import Axon from '../lib/axon.js';
import type { AxonDevice } from '../lib/axon.js';
import { axonUnit, OFFICER_TYPE, VEHICLE_TYPE } from '../lib/unit.js';

const NOW = Date.UTC(2026, 10, 18, 12);

const OPTS = { acronym: 'TPD', timeout: 5, officerType: OFFICER_TYPE, vehicleType: VEHICLE_TYPE, now: NOW };

function axon(attributes: Partial<AxonDevice['attributes']> = {}): AxonDevice {
    return {
        partnerId: 'partner-1',
        partnerName: 'Test PD',
        axonDeviceId: 'axon-1',
        deviceModel: 'AB4',
        deviceUpdateTimestamp: NOW,
        attributes: {
            deviceSerial: 'X60300001',
            location: { accuracy: 5, latitude: 39, longitude: -105, locationUpdateTimestamp: NOW - 1000 },
            status: 'RECORDING',
            assignees: [
                { assigneeType: 'USER', firstName: 'Sam', lastName: 'Second', badgeNumber: '2', userId: 'u2', primary: false },
                { assigneeType: 'USER', firstName: 'Jane', lastName: 'Doe', badgeNumber: '1', userId: 'u1', primary: true }
            ],
            ...attributes
        }
    };
}

test('axonUnit - officer callsign uses the primary assignee', () => {
    const record = axonUnit(axon(), OPTS);

    assert.equal(record?.external, 'axon-1');
    assert.equal(record?.device.name, 'TPD J. Doe');
    assert.equal(record?.device.type, OFFICER_TYPE);
    assert.equal(record?.device.stale, 300);
    assert.equal(record?.device.battery, null);

    assert.equal(axonUnit(axon(), { ...OPTS, acronym: undefined })?.device.name, 'J. Doe');
});

test('axonUnit - an officer takes precedence over a vehicle', () => {
    const vehicle = { assigneeType: 'VEHICLE', vehicleName: 'Patrol 12', vehicleId: 'v12' };

    assert.equal(axonUnit(axon({ vehicle }), OPTS)?.device.type, OFFICER_TYPE);

    const record = axonUnit(axon({ vehicle, assignees: [] }), OPTS);
    assert.equal(record?.device.type, VEHICLE_TYPE);
    assert.equal(record?.device.name, 'Patrol 12');

    assert.equal(axonUnit(axon({ vehicle: { ...vehicle, vehicleName: ' ' }, assignees: [] }), OPTS)?.device.name, 'X60300001');
});

test('axonUnit - docked, unlocated, stale & unassigned devices are skipped', () => {
    assert.equal(axonUnit(axon({ status: 'DOCKED' }), OPTS), null);
    assert.equal(axonUnit(axon({ location: undefined }), OPTS), null);
    assert.equal(axonUnit(axon({ location: { accuracy: 5, latitude: 39, longitude: -105, locationUpdateTimestamp: NOW - 5 * 60 * 1000 - 1 } }), OPTS), null);
    assert.equal(axonUnit(axon({ location: { accuracy: 5, latitude: 91, longitude: -105, locationUpdateTimestamp: NOW } }), OPTS), null);
    assert.equal(axonUnit(axon({ assignees: [] }), OPTS), null);
    assert.equal(axonUnit(axon({ assignees: [{ assigneeType: 'USER', firstName: 'Sam', lastName: 'Second', badgeNumber: '2', userId: 'u2', primary: false }] }), OPTS), null);
});

test('axonUnit - empty battery & signal arrays, battery clamp, links & long names', () => {
    const empty = axonUnit(axon({ batteries: [], signalStrengths: [] }), OPTS);
    assert.ok(empty);
    assert.equal(empty.device.battery, null);
    assert.equal(empty.device.metadata.signalStrength, undefined);

    assert.equal(axonUnit(axon({ batteries: [{ batteryPercentage: 140 }] }), OPTS)?.device.battery, 100);

    assert.deepEqual(axonUnit(axon({ links: { view: 'https://test.evidence.com/respond/device/1' } }), OPTS)?.device.links, [
        { name: 'Axon Respond', url: 'https://test.evidence.com/respond/device/1' }
    ]);
    assert.deepEqual(axonUnit(axon({ links: { view: '/respond/device/1' } }), OPTS)?.device.links, []);

    const long = axonUnit(axon({ assignees: [{ assigneeType: 'USER', firstName: 'Jane', lastName: 'D'.repeat(80), badgeNumber: '1', userId: 'u1', primary: true }] }), OPTS);
    assert.equal(long?.device.name.length, 64);
});

test('Axon.usable - a token is refreshed a minute before it expires', () => {
    assert.equal(Axon.usable({ access_token: 'a', expires: NOW + 61 * 1000 }, NOW), true);
    assert.equal(Axon.usable({ access_token: 'a', expires: NOW + 59 * 1000 }, NOW), false);
    assert.equal(Axon.usable({ access_token: 'a', expires: NOW - 1 }, NOW), false);
    assert.equal(Axon.usable({ access_token: '', expires: NOW + 3600 * 1000 }, NOW), false);
    assert.equal(Axon.usable({ access_token: 'a', expires: Number.NaN }, NOW), false);
    assert.equal(Axon.usable({}, NOW), false);
    assert.equal(Axon.usable(undefined, NOW), false);
});
