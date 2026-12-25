import type { Static } from '@sinclair/typebox';
import { Type } from '@sinclair/typebox';
import type { AxonDevice } from './axon.js';
import { DeviceSync } from './devices.js';
import type { SyncedRecord } from './devices.js';

export const SYSTEM = 'axon';
export const SCHEMA_DEVICE = 'device';
export const MANUFACTURER = 'Axon';

/** MIL-STD-2525E friendly Law Enforcement Land Unit - broadcast as the `a-f-G-U-U-L-C` CoT type */
export const OFFICER_TYPE = '10031000002007000000';

/** MIL-STD-2525E friendly Land Equipment Vehicle - broadcast as the `a-f-G-E-V` CoT type */
export const VEHICLE_TYPE = '10031500001200000000';

/** Metadata stored on every Axon Device */
export const DeviceSchema = Type.Object({
    partnerName: Type.String(),
    axonDeviceId: Type.String(),
    deviceModel: Type.Optional(Type.String()),
    deviceUpdateTimestamp: Type.Integer(),
    deviceSerial: Type.String(),
    location_accuracy: Type.Number(),
    location_latitude: Type.Number(),
    location_longitude: Type.Number(),
    location_locationUpdateTimestamp: Type.Integer(),
    status: Type.String(),
    stream_isStreamable: Type.Boolean(),
    signalStrength: Type.Optional(Type.String()),
    battery: Type.Optional(Type.Integer()),
    primary_assignee_firstName: Type.Optional(Type.String()),
    primary_assignee_lastName: Type.Optional(Type.String()),
    primary_assignee_badgeNumber: Type.Optional(Type.String()),
    primary_assignee_userId: Type.Optional(Type.String()),

    vehicle_vehicleId: Type.Optional(Type.String()),
    vehicle_assigneeType: Type.Optional(Type.String()),
    vehicle_vehicleName: Type.Optional(Type.String())
});

export type UnitOptions = {
    /** Prefix of an officer's callsign */
    acronym?: string;
    /** Minutes a location stays usable for after Axon reported it */
    timeout: number;
    officerType: string;
    vehicleType: string;
    now?: number;
};

function battery(device: AxonDevice): number | null {
    const level = device.attributes.batteries?.[0]?.batteryPercentage;

    if (typeof level !== 'number' || !Number.isFinite(level)) return null;

    return Math.min(100, Math.max(0, level));
}

/**
 * The Device an Axon device is written as - null for a device that is
 * docked, has no recent location or is assigned to neither an officer nor
 * a vehicle
 */
export function axonUnit(device: AxonDevice, opts: UnitOptions): SyncedRecord | null {
    const { attributes } = device;
    const { location, vehicle } = attributes;
    const now = opts.now ?? Date.now();

    if (attributes.status === 'DOCKED') return null;
    if (!location) return null;
    if (location.locationUpdateTimestamp < now - opts.timeout * 60 * 1000) return null;
    if (!Number.isFinite(location.latitude) || !Number.isFinite(location.longitude)) return null;
    if (Math.abs(location.latitude) > 90 || Math.abs(location.longitude) > 180) return null;

    const primary = (attributes.assignees ?? []).find((user) => user.primary);

    if (!primary && !vehicle) return null;

    const metadata: Static<typeof DeviceSchema> = {
        partnerName: device.partnerName,
        axonDeviceId: device.axonDeviceId,
        deviceModel: device.deviceModel,
        deviceUpdateTimestamp: device.deviceUpdateTimestamp,
        deviceSerial: attributes.deviceSerial,
        location_accuracy: location.accuracy,
        location_latitude: location.latitude,
        location_longitude: location.longitude,
        location_locationUpdateTimestamp: location.locationUpdateTimestamp,
        status: attributes.status,
        stream_isStreamable: attributes.stream?.isStreamable ?? false,
        signalStrength: attributes.signalStrengths?.[0]?.signalStrength,
        battery: attributes.batteries?.[0]?.batteryPercentage,
        primary_assignee_firstName: primary?.firstName,
        primary_assignee_lastName: primary?.lastName,
        primary_assignee_badgeNumber: primary?.badgeNumber,
        primary_assignee_userId: primary?.userId,
        vehicle_vehicleId: vehicle?.vehicleId,
        vehicle_assigneeType: vehicle?.assigneeType,
        vehicle_vehicleName: vehicle?.vehicleName
    };

    let name: string;
    let type: string;
    let remarks: Array<string>;

    if (primary) {
        name = `${opts.acronym ?? ''} ${primary.firstName.slice(0, 1)}. ${primary.lastName}`.trim();
        type = opts.officerType;
        remarks = ['Type: Officer', `Agency: ${device.partnerName}`, `Name: ${primary.firstName} ${primary.lastName}`];
    } else {
        name = vehicle?.vehicleName.trim() ?? '';
        type = opts.vehicleType;
        remarks = ['Type: Vehicle', `Agency: ${device.partnerName}`, `Name: ${vehicle?.vehicleName ?? ''}`];
    }

    const view = attributes.links?.view;

    return {
        external: device.axonDeviceId,
        device: {
            name: DeviceSync.clampName(name || attributes.deviceSerial || device.axonDeviceId),
            type,
            geometry: { type: 'Point', coordinates: [location.longitude, location.latitude] },
            manufacturer: MANUFACTURER,
            model: device.deviceModel ?? '',
            serial: attributes.deviceSerial,
            status: attributes.status,
            battery: battery(device),
            stale: Math.max(1, Math.round(opts.timeout * 60)),
            remarks: remarks.join('\n'),
            metadata,
            links: view?.startsWith('https://') ? [{ name: 'Axon Respond', url: view }] : []
        }
    };
}
