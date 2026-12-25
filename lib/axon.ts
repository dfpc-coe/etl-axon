import type { Static } from '@sinclair/typebox';
import { Type } from '@sinclair/typebox';
import { fetch } from '@tak-ps/etl';

const TokenSchema = Type.Object({
    access_token: Type.String(),
    expires_on: Type.Integer()
});

/** Device state as returned by the Axon Respond API */
export const AxonDeviceSchema = Type.Object({
    partnerId: Type.String(),
    partnerName: Type.String(),
    axonDeviceId: Type.String(),
    deviceModel: Type.Optional(Type.String()),
    deviceUpdateTimestamp: Type.Integer(),
    attributes: Type.Object({
        deviceSerial: Type.String(),
        location: Type.Optional(Type.Object({
            accuracy: Type.Number(),
            latitude: Type.Number(),
            longitude: Type.Number(),
            locationUpdateTimestamp: Type.Integer()
        })),
        status: Type.String(),
        stream: Type.Optional(Type.Object({
            isStreamable: Type.Boolean(),
            reason: Type.Optional(Type.String())
        })),
        links: Type.Optional(Type.Object({
            view: Type.String()
        })),
        signalStrengths: Type.Optional(Type.Array(Type.Object({
            signalStrength: Type.String()
        }))),
        batteries: Type.Optional(Type.Array(Type.Object({
            batteryPercentage: Type.Integer()
        }))),
        connectedDevices: Type.Optional(Type.Array(Type.Object({
            axonDeviceId: Type.String()
        }))),
        vehicle: Type.Optional(Type.Object({
            assigneeType: Type.String(),
            vehicleName: Type.String(),
            vehicleId: Type.String()
        })),
        assignees: Type.Optional(Type.Array(Type.Object({
            assigneeType: Type.String(),
            firstName: Type.String(),
            lastName: Type.String(),
            badgeNumber: Type.String(),
            userId: Type.String(),
            primary: Type.Boolean()
        })))
    })
});

export type AxonDevice = Static<typeof AxonDeviceSchema>;

const AxonDeviceList = Type.Object({
    meta: Type.Object({
        correlationId: Type.String(),
        serverTimestamp: Type.Integer(),
        totalHits: Type.Optional(Type.Integer()),
        count: Type.Optional(Type.Integer())
    }),
    data: Type.Optional(Type.Array(AxonDeviceSchema))
});

export type AxonToken = {
    access_token: string;
    /** Unix ms the token expires at */
    expires: number;
};

export type AxonOptions = {
    /** Origins exempt from the SSRF checks - never taken from Layer config */
    allow?: string[];
    /** Base URL of the agency - ie: https://<agency>.evidence.com */
    url: string;
    partner: string;
    client: string;
    secret: string;
    debug?: boolean;
};

/**
 * Axon Evidence OAuth & Respond device state API
 */
export default class Axon {
    base: URL;
    allow: string[];
    partner: string;
    client: string;
    secret: string;
    debug: boolean;

    static PAGE_SIZE = 2000;
    static MAX_PAGES = 50;
    static TOKEN_MARGIN = 60 * 1000;

    constructor(opts: AxonOptions) {
        this.base = new URL(opts.url.endsWith('/') ? opts.url : `${opts.url}/`);
        this.allow = opts.allow ?? [];
        this.partner = opts.partner;
        this.client = opts.client;
        this.secret = opts.secret;
        this.debug = opts.debug ?? false;
    }

    /** A stored token is reused until a minute before it expires */
    static usable(token: Partial<AxonToken> | undefined, now = Date.now()): token is AxonToken {
        if (!token?.access_token || typeof token.expires !== 'number' || !Number.isFinite(token.expires)) return false;

        return token.expires - Axon.TOKEN_MARGIN > now;
    }

    async token(): Promise<AxonToken> {
        const res = await fetch(new URL('api/oauth2/token', this.base), {
            method: 'POST',
            headers: {
                'content-type': 'application/x-www-form-urlencoded'
            },
            body: new URLSearchParams({
                grant_type: 'client_credentials',
                partner_id: this.partner,
                client_id: this.client,
                client_secret: this.secret
            }),
            safeUrlAllow: this.allow
        });

        if (!res.ok) {
            throw new Error(`Axon OAuth Request Failed: ${res.status} ${await res.text()}`);
        }

        const body = await res.typed(TokenSchema);

        return { access_token: body.access_token, expires: body.expires_on };
    }

    /**
     * Every device state visible to the API client - null when Axon returns
     * no data array, which it does for a client missing the device scopes
     */
    async devices(token: string): Promise<Array<AxonDevice> | null> {
        const devices: Array<AxonDevice> = [];

        for (let page = 0; page < Axon.MAX_PAGES; page++) {
            const res = await fetch(new URL('respond/api/v1/devices/states/search', this.base), {
                method: 'POST',
                headers: {
                    'Accept': 'application/json',
                    'Content-Type': 'application/json',
                    'Client-Type': 'EXTERNAL',
                    'Authorization': `Bearer ${token}`
                },
                body: JSON.stringify({
                    from: page * Axon.PAGE_SIZE,
                    size: Axon.PAGE_SIZE
                }),
                safeUrlAllow: this.allow
            });

            if (!res.ok) {
                throw new Error(`Axon devices Failed: ${res.status} ${await res.text()}`);
            }

            const body = await res.typed(AxonDeviceList, { verbose: true });
            if (this.debug) console.log(`ok - Axon devices page ${page}:`, JSON.stringify(body));

            if (body.data === undefined) return page === 0 ? null : devices;

            devices.push(...body.data);

            if (body.data.length === 0) break;
            if ((body.meta.totalHits ?? 0) <= (page + 1) * Axon.PAGE_SIZE) break;
        }

        return devices;
    }
}
