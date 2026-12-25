import type { TSchema } from '@sinclair/typebox';
import { Type } from '@sinclair/typebox';
import type { Event, NamedSchema } from '@tak-ps/etl';
import ETL, { SchemaType, handler as internal, local, DataFlowType, InvocationType } from '@tak-ps/etl';
import Axon from './lib/axon.js';
import type { AxonToken } from './lib/axon.js';
import { DeviceSchema, SCHEMA_DEVICE, SYSTEM, OFFICER_TYPE, VEHICLE_TYPE, axonUnit } from './lib/unit.js';
import type { DeviceCache, SyncedRecord } from './lib/devices.js';
import { DeviceCacheSchema, DeviceSync } from './lib/devices.js';

const InputSchema = Type.Object({
    AgencyName: Type.String({
        description: 'Account Name used to login to evidence.com'
    }),
    AgencyAcronym: Type.Optional(Type.String({
        description: 'Used to prefix the Callsign'
    })),
    DataTimeout: Type.Integer({
        description: 'Minutes after its last reported location a Device is dropped from TAK clients',
        default: 5,
        minimum: 1
    }),
    PartnerID: Type.String({
        description: 'Generated as part of API Access Flow'
    }),
    ClientID: Type.String({
        description: 'Generated as part of API Access Flow'
    }),
    ClientSecret: Type.String({
        description: 'Generated as part of API Access Flow'
    }),
    OfficerType: Type.String({
        'default': OFFICER_TYPE,
        '@widget': 'type',
        'description': 'MIL-STD-2525E Symbol ID of a Device assigned to an officer - defaults to a friendly law enforcement unit'
    }),
    VehicleType: Type.String({
        'default': VEHICLE_TYPE,
        '@widget': 'type',
        'description': 'MIL-STD-2525E Symbol ID of a Device assigned to a vehicle - defaults to a friendly land vehicle'
    }),
    Channels: Type.Array(Type.Integer({ minimum: 0 }), {
        default: [],
        description: 'TAK Channel bitpos values new Devices are shared with - empty inherits the Channels of the Layer\'s Connection; Channel assignments of existing Devices are never changed'
    }),
    DEBUG: Type.Boolean({
        default: false,
        description: 'Print results in logs'
    })
});

export default class Task extends ETL {
    static name = 'etl-axon'
    static flow = [ DataFlowType.Incoming ];
    static invocation = [ InvocationType.Schedule ];

    safeUrlAllow: string[] = [];

    async schema(
        type: SchemaType = SchemaType.Input,
        flow: DataFlowType = DataFlowType.Incoming
    ): Promise<TSchema | Array<NamedSchema>> {
        if (flow !== DataFlowType.Incoming) return Type.Object({});

        if (type === SchemaType.Input) return InputSchema;

        return [
            { id: SCHEMA_DEVICE, schema: DeviceSchema }
        ];
    }

    async control(): Promise<void> {
        const env = await this.env(InputSchema);

        const axon = new Axon({
            url: this.agencyUrl(env.AgencyName),
            allow: this.safeUrlAllow,
            partner: env.PartnerID,
            client: env.ClientID,
            secret: env.ClientSecret,
            debug: env.DEBUG
        });

        const stored = await this.storedToken();
        let token: AxonToken;

        if (Axon.usable(stored)) {
            token = stored;
        } else {
            console.log('ok - Requesting New Token');

            token = await axon.token();

            await this.patchEphemeral({
                access_token: token.access_token,
                access_token_expires: String(token.expires)
            });
        }

        console.log('ok - requesting devices');

        const devices = await axon.devices(token.access_token);

        if (devices === null) {
            console.log('not ok - No Devices Data Returned - Is the API Token Scoped Correctly?');
            return;
        }

        const records: Array<SyncedRecord> = [];

        for (const device of devices) {
            const record = axonUnit(device, {
                acronym: env.AgencyAcronym,
                timeout: env.DataTimeout,
                officerType: env.OfficerType,
                vehicleType: env.VehicleType
            });

            if (record) records.push(record);
        }

        console.log(`ok - obtained ${devices.length} devices, ${records.length} located & assigned`);

        const sync = new DeviceSync(this.api, await this.deviceCache(), {
            system: SYSTEM,
            channels: env.Channels
        });

        await sync.syncAll(records);

        await this.patchEphemeral({ devices: sync.cache });

        console.log(`ok - ${sync.summary()}`);
    }

    agencyUrl(agency: string): string {
        if (!/^[a-z0-9-]+$/i.test(agency)) throw new Error('AgencyName must be the evidence.com account name alone - letters, numbers & dashes');

        return `https://${agency}.evidence.com`;
    }

    async storedToken(): Promise<Partial<AxonToken>> {
        const ephemeral = (await this.fetchLayer()).incoming?.ephemeral;

        return {
            access_token: typeof ephemeral?.access_token === 'string' ? ephemeral.access_token : undefined,
            expires: typeof ephemeral?.access_token_expires === 'string' ? Number(ephemeral.access_token_expires) : undefined
        };
    }

    async deviceCache(): Promise<DeviceCache> {
        const layer = await this.fetchLayer();

        try {
            return this.type(DeviceCacheSchema, layer.incoming?.ephemeral.devices ?? {});
        } catch {
            return {};
        }
    }

    /**
     * The ephemeral store is replaced on every write - merge so the token
     * & the Device cache never clobber each other
     */
    async patchEphemeral(values: Record<string, unknown>): Promise<void> {
        const layer = await this.fetchLayer();
        const ephemeral = { ...layer.incoming?.ephemeral, ...values };

        await this.setEphemeral(ephemeral);

        if (layer.incoming) layer.incoming.ephemeral = ephemeral;
    }
}

await local(await Task.init(import.meta.url), import.meta.url);
export async function handler(event: Event = {}): ReturnType<typeof internal> {
    return internal(await Task.init(import.meta.url), event);
}

