# CHANGELOG

## Emoji Cheatsheet
- :pencil2: doc updates
- :bug: when fixing a bug
- :rocket: when making general improvements
- :white_check_mark: when adding tests
- :arrow_up: when upgrading dependencies
- :tada: when adding new features

## Version History

### Pending Release

### v1.21.0

- :bug: `AgencyName` was placed in the request host unchecked and that host was exempted from the SSRF checks, so a Layer could be pointed at an internal address - the name must now be letters, numbers & dashes and the exemption is removed
- :arrow_up: Update `@tak-ps/node-safeurl` to v1.11.0 - guards the connect address against DNS rebinding and drops credential headers on a cross-origin redirect
- :rocket: Pass the tag name to the release workflow through the environment & add a `.dockerignore`
- :rocket: **Breaking** Write each Axon device as a Core Device through the `@tak-ps/etl` Device SDK instead of submitting CoT Features - the Layer needs the `device:create`, `device:read` & `device:update` permissions in place of `feature:*`
- :rocket: `DataTimeout` is applied as the Device `stale` - a Device that is docked, unassigned or stops reporting a location is dropped from TAK clients once it has passed
- :tada: Add `OfficerType`, `VehicleType` & `Channels` configuration
- :bug: Refresh the OAuth token a minute before it expires instead of a minute after
- :bug: Storing a new OAuth token no longer clears the rest of the ephemeral store
- :bug: An empty `signalStrengths` or `batteries` array no longer fails the run
- :white_check_mark: Add unit tests

### v1.20.0

- :arrow_up: Update Core Dependencies

### v1.20.1

- :bug: Avoid sending 1 paged requests

### v1.20.0

- :arrow_up: Migrate to TS7 for blazing build times
- :arrow_up: Migrate off ESLint onto OXLint for blazing lint times
- :bug: Fix numerous small bugs in the codebase surfaced by OXLint

### v1.19.0

- :arrow_up: Update `@tak-ps/etl` to 11.x - Output schemas are published as named schemas, as required by CloudTAK v14

### v1.18.0

- :arrow_up: Update Core Dependencies

### v1.17.0

- :arrow_up: Update Core Dependencies

### v1.16.1

- :bug: Allow devices without `deviceModel` or `stream` in the device state response

### v1.16.0

- :rocket: Add Capabilities document
- :arrow_up: Update GH Actions

### v1.15.2

- :rocket: Print additional debug info on auth failure

### v1.15.1

- :bug: Remove debug code

### v1.15.0

- :arrow_up: Update Core Dependencies

### v1.14.0

- :arrow_up: Update Core Dependencies

### v1.13.0

- :arrow_up: Update Core Dependencies

### v1.12.0

- :arrow_up: Update Core Dependencies

### v1.11.0

- :arrow_up: Update Core Dependencies

### v1.10.0

- :rocket: If Data Array is `undefined` print warning and exit

### v1.9.0

- :arrow_up: Update Core Dependencies

### v1.8.0

- :arrow_up: Update Core Dependencies

### v1.7.0

- :rocket: Update Core Deps

### v1.6.0

- :rocket: Update Core Deps

### v1.5.0

- :tada: Add support for AXON Fleet Hub Devices

### v1.4.0

- :arrow_up: Update Core Deps

### v1.3.0

- :rocket: Make Location Optional

### v1.2.0

- :rocket: Add customizable timeout

### v1.1.1

- :rocket: Update Callsign Generation

### v1.1.0

- :rocket: Data Ingestion working

### v1.0.0

- :rocket: Initial Approach

