import test from 'node:test';
import assert from 'node:assert';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { SchemaType, DataFlowType } from '@tak-ps/etl';

process.env.ETL_API = process.env.ETL_API || 'http://localhost:5001';
process.env.ETL_LAYER = process.env.ETL_LAYER || '1';
process.env.ETL_TOKEN = process.env.ETL_TOKEN || 'etl.test-token';

const { default: Task } = await import('../task.js');

const ACCESS = 'axon-access-token';

type Camera = Record<string, unknown> & { axonDeviceId: string };
type Device = Record<string, unknown> & { id: string; external_ids: Record<string, string> };

type Mock = {
    base: string;
    requests: Array<{ method: string; url: string }>;
    searches: Array<{ from: number; size: number }>;
    cameras: Array<Camera>;
    devices: Map<string, Device>;
    ephemeral: Record<string, unknown>;
    expires: number;
    scoped: boolean;
    close: () => Promise<void>;
};

function camera(n: number, attributes: Record<string, unknown> = {}, overrides: Record<string, unknown> = {}): Camera {
    return {
        partnerId: 'partner-1',
        partnerName: 'Test PD',
        axonDeviceId: `axon-${n}`,
        deviceModel: 'AB4',
        deviceUpdateTimestamp: Date.now(),
        attributes: {
            deviceSerial: `X6030${String(n).padStart(4, '0')}`,
            location: {
                accuracy: 5,
                latitude: 39 + n / 1000,
                longitude: -105,
                locationUpdateTimestamp: Date.now() - 1000
            },
            status: 'RECORDING',
            batteries: [{ batteryPercentage: 87 }],
            signalStrengths: [{ signalStrength: 'GOOD' }],
            assignees: [{
                assigneeType: 'USER',
                firstName: 'Jane',
                lastName: `Doe${n}`,
                badgeNumber: String(n),
                userId: `user-${n}`,
                primary: true
            }],
            ...attributes
        },
        ...overrides
    };
}

/** Serves the Axon OAuth & Respond API and enough of the CloudTAK Device & ephemeral API for the task */
async function mock(cameras: Array<Camera>): Promise<Mock> {
    const state: Mock = {
        base: '',
        requests: [],
        searches: [],
        cameras,
        devices: new Map(),
        ephemeral: {},
        expires: Date.now() + 60 * 60 * 1000,
        scoped: true,
        close: async () => {}
    };

    let seq = 0;

    const server = http.createServer((req, res) => {
        const url = new URL(req.url || '/', 'http://localhost');
        state.requests.push({ method: req.method || '', url: url.pathname });

        const json = (status: number, payload: unknown): void => {
            res.writeHead(status, { 'Content-Type': 'application/json' });
            res.end(JSON.stringify(payload));
        };

        const read = (handle: (raw: string) => void): void => {
            let raw = '';
            req.on('data', (chunk: Buffer) => { raw += chunk.toString(); });
            req.on('end', () => { handle(raw); });
        };

        const body = (handle: (input: Record<string, unknown>) => void): void => {
            read((raw) => { handle(raw ? JSON.parse(raw) as Record<string, unknown> : {}); });
        };

        if (req.method === 'POST' && url.pathname === '/api/oauth2/token') {
            read((raw) => {
                const form = new URLSearchParams(raw);

                if (form.get('client_secret') !== 'secret') {
                    json(401, { error: 'invalid_client' });
                    return;
                }

                json(200, {
                    access_token: ACCESS,
                    token_type: 'Bearer',
                    expires_in: 3600,
                    expires_on: state.expires,
                    not_before: Date.now(),
                    version: '1.0',
                    entity: { type: 'client', id: form.get('client_id'), partner_id: form.get('partner_id') }
                });
            });
            return;
        }

        if (req.method === 'POST' && url.pathname === '/respond/api/v1/devices/states/search') {
            body((input) => {
                if (req.headers.authorization !== `Bearer ${ACCESS}`) {
                    json(401, { error: 'unauthorized' });
                    return;
                }

                const from = Number(input.from);
                const size = Number(input.size);
                state.searches.push({ from, size });

                const meta = { correlationId: 'c', serverTimestamp: Date.now() };

                if (!state.scoped) {
                    json(200, { meta });
                    return;
                }

                const data = state.cameras.slice(from, from + size);
                json(200, { meta: { ...meta, totalHits: state.cameras.length, count: data.length }, data });
            });
            return;
        }

        if (req.method === 'GET' && url.pathname === '/api/core/device') {
            const limit = Number(url.searchParams.get('limit') ?? 10);
            const page = Number(url.searchParams.get('page') ?? 0);
            const items = [...state.devices.values()];
            json(200, { total: items.length, items: items.slice(page * limit, (page + 1) * limit) });
            return;
        }

        if (req.method === 'POST' && url.pathname === '/api/core/device') {
            body((input) => {
                const { external_id, ...rest } = input as { external_id?: { system: string; value: string } };
                const created: Device = {
                    id: `00000000-0000-4000-8000-${String(++seq).padStart(12, '0')}`,
                    ...rest,
                    external_ids: external_id ? { [external_id.system]: external_id.value } : {}
                };
                state.devices.set(created.id, created);
                json(200, created);
            });
            return;
        }

        const patch = url.pathname.match(/^\/api\/core\/device\/([^/]+)$/);
        if (req.method === 'PATCH' && patch) {
            body((input) => {
                const existing = state.devices.get(patch[1]);
                if (!existing) {
                    json(404, { status: 404, message: 'Device Not Found' });
                    return;
                }

                Object.assign(existing, input);
                json(200, existing);
            });
            return;
        }

        if (req.method === 'PUT' && url.pathname === '/api/connection/1/layer/1/incoming/ephemeral') {
            body((input) => {
                state.ephemeral = input;
                json(200, {});
            });
            return;
        }

        json(404, { status: 404, message: 'not found' });
    });

    await new Promise<void>((resolve) => { server.listen(0, '127.0.0.1', resolve); });
    state.base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
    state.close = () => new Promise((resolve) => { server.close(() => { resolve(); }); });

    return state;
}

async function run(api: Mock, environment: Record<string, unknown> = {}, ephemeral: Record<string, unknown> = {}) {
    process.env.ETL_API = api.base;
    const task = await Task.init() as InstanceType<typeof Task>;

    const layer = {
        id: 1,
        connection: 1,
        task: 'etl-axon-v2.0.0',
        incoming: {
            environment: { AgencyName: 'test', AgencyAcronym: 'TPD', PartnerID: 'partner-1', ClientID: 'client', ClientSecret: 'secret', ...environment },
            ephemeral
        }
    };

    // @ts-expect-error partial layer for testing
    task.fetchLayer = async () => layer;
    // @ts-expect-error private in base
    task.layer = layer;
    task.agencyUrl = () => api.base;
    task.safeUrlAllow = [api.base];

    await task.control();

    return task;
}

function device(api: Mock, external: string): Device {
    const found = [...api.devices.values()].find((d) => d.external_ids.axon === external);
    assert.ok(found, `no Device for Axon device ${external}`);
    return found;
}

test('Task config & schemas', async () => {
    assert.equal(Task.name, 'etl-axon');
    assert.deepEqual(Task.flow, [DataFlowType.Incoming]);

    const task = await Task.init() as InstanceType<typeof Task>;
    assert.equal(task.agencyUrl('denver'), 'https://denver.evidence.com');

    const input = await task.schema(SchemaType.Input, DataFlowType.Incoming);
    assert.ok(!Array.isArray(input));
    const properties = input.properties as Record<string, Record<string, unknown>>;
    assert.deepEqual(Object.keys(properties), ['AgencyName', 'AgencyAcronym', 'DataTimeout', 'PartnerID', 'ClientID', 'ClientSecret', 'OfficerType', 'VehicleType', 'Channels', 'DEBUG']);
    assert.equal(properties.OfficerType.default, '10031000002007000000');
    assert.equal(properties.VehicleType.default, '10031500001200000000');
    assert.equal(properties.OfficerType['@widget'], 'type');

    const output = await task.schema(SchemaType.Output, DataFlowType.Incoming);
    assert.ok(Array.isArray(output));
    assert.deepEqual(output.map((named) => named.id), ['device']);
});

test('control - creates a Device per located & assigned Axon device', async () => {
    const api = await mock([
        camera(1),
        camera(2, { assignees: [], vehicle: { assigneeType: 'VEHICLE', vehicleName: 'Patrol 12', vehicleId: 'veh-12' }, batteries: [], signalStrengths: [] }),
        camera(3, { status: 'DOCKED' }),
        camera(4, { location: undefined }),
        camera(5, { location: { accuracy: 5, latitude: 39, longitude: -105, locationUpdateTimestamp: Date.now() - 6 * 60 * 1000 } }),
        camera(6, { assignees: [] })
    ]);

    try {
        await run(api);

        assert.deepEqual(api.requests.slice(0, 4), [
            { method: 'POST', url: '/api/oauth2/token' },
            { method: 'PUT', url: '/api/connection/1/layer/1/incoming/ephemeral' },
            { method: 'POST', url: '/respond/api/v1/devices/states/search' },
            { method: 'GET', url: '/api/core/device' }
        ]);
        assert.deepEqual(api.searches, [{ from: 0, size: 2000 }]);
        assert.equal(api.devices.size, 2);

        const officer = device(api, 'axon-1');
        assert.equal(officer.name, 'TPD J. Doe1');
        assert.equal(officer.type, '10031000002007000000');
        assert.deepEqual(officer.geometry, { type: 'Point', coordinates: [-105, 39.001] });
        assert.equal(officer.manufacturer, 'Axon');
        assert.equal(officer.model, 'AB4');
        assert.equal(officer.serial, 'X60300001');
        assert.equal(officer.status, 'RECORDING');
        assert.equal(officer.battery, 87);
        assert.equal(officer.stale, 300);
        assert.equal(officer.remarks, 'Type: Officer\nAgency: Test PD\nName: Jane Doe1');
        assert.equal(officer.channels, undefined);
        const metadata = officer.metadata as Record<string, unknown>;
        assert.equal(metadata.axonDeviceId, 'axon-1');
        assert.equal(metadata.primary_assignee_badgeNumber, '1');
        assert.equal(metadata.signalStrength, 'GOOD');

        const vehicle = device(api, 'axon-2');
        assert.equal(vehicle.name, 'Patrol 12');
        assert.equal(vehicle.type, '10031500001200000000');
        assert.equal(vehicle.battery, null);
        assert.equal(vehicle.remarks, 'Type: Vehicle\nAgency: Test PD\nName: Patrol 12');

        assert.equal(api.ephemeral.access_token, ACCESS);
        assert.equal(api.ephemeral.access_token_expires, String(api.expires));
        assert.deepEqual(Object.keys(api.ephemeral.devices as object).sort(), ['axon-1', 'axon-2']);
    } finally {
        await api.close();
    }
});

test('control - a stored token is reused & only changed Devices are updated', async () => {
    const cameras = [camera(1), camera(2)];
    const api = await mock(cameras);

    try {
        await run(api);

        api.requests = [];
        await run(api, {}, { other: 'kept', ...api.ephemeral });

        assert.deepEqual(api.requests, [
            { method: 'POST', url: '/respond/api/v1/devices/states/search' },
            { method: 'PUT', url: '/api/connection/1/layer/1/incoming/ephemeral' }
        ]);
        assert.equal(api.ephemeral.other, 'kept');
        assert.equal(api.ephemeral.access_token, ACCESS);

        api.cameras[1] = camera(2, { location: { accuracy: 5, latitude: 40, longitude: -105, locationUpdateTimestamp: Date.now() }, status: 'READY' });
        api.requests = [];
        await run(api, {}, { ...api.ephemeral });

        const moved = device(api, 'axon-2');
        assert.deepEqual(api.requests.filter((r) => r.method === 'PATCH' || r.url === '/api/core/device'), [
            { method: 'PATCH', url: `/api/core/device/${moved.id}` }
        ]);
        assert.deepEqual(moved.geometry, { type: 'Point', coordinates: [-105, 40] });
        assert.equal(moved.status, 'READY');
        assert.equal(api.devices.size, 2);
    } finally {
        await api.close();
    }
});

test('control - a docked Device is left untouched to expire by its stale', async () => {
    const api = await mock([camera(1)]);

    try {
        await run(api);
        const before = structuredClone(device(api, 'axon-1'));

        api.cameras[0] = camera(1, { status: 'DOCKED' });
        api.requests = [];
        await run(api, {}, { ...api.ephemeral });

        assert.equal(api.requests.filter((r) => r.method === 'PATCH').length, 0);
        assert.deepEqual(device(api, 'axon-1'), before);
        assert.deepEqual(Object.keys(api.ephemeral.devices as object), ['axon-1']);
    } finally {
        await api.close();
    }
});

test('control - an expiring token is replaced without losing the Device cache', async () => {
    const api = await mock([camera(1)]);

    try {
        await run(api);

        api.requests = [];
        await run(api, {}, { ...api.ephemeral, access_token_expires: String(Date.now() + 30 * 1000) });

        assert.deepEqual(api.requests.map((r) => r.url), [
            '/api/oauth2/token',
            '/api/connection/1/layer/1/incoming/ephemeral',
            '/respond/api/v1/devices/states/search',
            '/api/connection/1/layer/1/incoming/ephemeral'
        ]);
        assert.deepEqual(Object.keys(api.ephemeral.devices as object), ['axon-1']);
        assert.equal(api.devices.size, 1);
    } finally {
        await api.close();
    }
});

test('control - every page of devices is read', async () => {
    const api = await mock(Array.from({ length: 2005 }, (_, i) => camera(i + 1, i < 3 ? {} : { status: 'DOCKED' })));

    try {
        await run(api);

        assert.deepEqual(api.searches, [{ from: 0, size: 2000 }, { from: 2000, size: 2000 }]);
        assert.equal(api.devices.size, 3);
    } finally {
        await api.close();
    }
});

test('control - OfficerType, VehicleType, DataTimeout & Channels are applied to new Devices', async () => {
    const api = await mock([
        camera(1),
        camera(2, { assignees: [], vehicle: { assigneeType: 'VEHICLE', vehicleName: 'Patrol 12', vehicleId: 'veh-12' } })
    ]);

    try {
        await run(api, { OfficerType: '10031000000000000000', VehicleType: '10031500000000000000', DataTimeout: 15, Channels: [2, 4] });

        const officer = device(api, 'axon-1');
        assert.equal(officer.type, '10031000000000000000');
        assert.equal(officer.stale, 900);
        assert.deepEqual(officer.channels, [2, 4]);
        assert.equal(device(api, 'axon-2').type, '10031500000000000000');
    } finally {
        await api.close();
    }
});

test('control - surfaces OAuth, scope & API failures', async () => {
    const api = await mock([camera(1)]);

    try {
        await assert.rejects(run(api, { ClientSecret: 'wrong' }), /Axon OAuth Request Failed: 401/);

        await assert.rejects(
            run(api, {}, { access_token: 'revoked', access_token_expires: String(Date.now() + 60 * 60 * 1000) }),
            /Axon devices Failed: 401/
        );

        api.scoped = false;
        await run(api);
        assert.equal(api.devices.size, 0);
        assert.equal(api.ephemeral.devices, undefined);
    } finally {
        await api.close();
    }
});
