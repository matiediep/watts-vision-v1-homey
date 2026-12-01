# Watts Vision V1 for Homey Pro

Control the room thermostats connected to a Watts BT-CT02-RF central unit from Homey Pro. The app uses the original Watts Vision cloud and account. The BT-CT02-RF was used for room-by-room control in underfloor heating installations, including systems with a heat pump.

![Watts Vision V1 and a Watts room thermostat](assets/images/large.jpg)

## Compatibility

- **Homey Pro** with Homey software 12.0.0 or later.
- **Watts BT-CT02-RF** connected to the internet and linked to your original Watts Vision account, with at least one room thermostat paired to it.
- The [original Watts portal](https://smarthome.wattselectronics.com/) is the login used by this integration. The [official Watts Vision Plus app](https://homey.app/en-us/app/com.watts.visionplus/) uses a separate account for the newer service. Compatibility with other central units on the original cloud has yet to be verified.

## Installation

[Download Watts Vision V1 v0.1.17 as a ZIP](https://github.com/matiediep/watts-vision-v1-homey/releases/download/v0.1.17/watts-vision-v1-homey-v0.1.17.zip). Find release notes and earlier downloads on [GitHub Releases](https://github.com/matiediep/watts-vision-v1-homey/releases). The [Homey Test page](https://homey.app/a/nl.tieleman.watts/test/) shows which version is available through Homey.

To install the GitHub release manually, extract the ZIP and open a terminal in the extracted folder. With Node.js and npm installed, run:

```sh
npx --yes homey login
npx --yes homey select
npx --yes homey app install
```

Select your Homey Pro when prompted. On Homey, choose **Devices → Add device → Watts Vision V1 → Watts Vision V1 Thermostat**. Sign in with your original Watts Vision account and select the room thermostats you want to add. The app settings let you update your account and change the default 15-minute polling interval.

## Thermostat controls

Homey displays room temperature, target temperature, the active program mode, heating or cooling activity when provided by Watts, and the low-battery alarm. Watts reports a battery alarm and does not provide a battery percentage through this integration. Use the tile to adjust the target temperature, select **Comfort**, **Week schedule**, **Eco**, **Frost protection**, or **Off**, or choose **Read again** for an immediate check. In Off or Boost, use the appropriate mode or Boost control before changing the regular target temperature.

## Flow cards

| Scope | Cards |
| --- | --- |
| Room thermostat | Set or adjust the target temperature, select a program mode, start Boost for a set time and temperature, or stop Boost. |
| Room thermostat events | React when heating starts or stops, the thermostat becomes unavailable, or the measured temperature stays the same for 24 hours. An unavailability event provides a reason, and the 24-hour event provides the measured temperature. Homey also supplies built-in temperature and battery cards. |
| Watts installation | Plan a holiday by selecting the departure and return dates and times and a heating mode, or cancel a planned or active holiday. |

Homey detects changes during polling. An unchanged temperature is a prompt to check the thermostat or gateway. It can also occur while the sensor is reporting normally.

## Project and support

The app connects directly to Watts over HTTPS. It uses your password during sign-in and keeps the email address and a renewable Watts session on Homey. If Watts expires or revokes the session, sign in again in the app settings. On upgrade from a version that stored passwords, the app removes the old password after verifying the replacement session for the paired installation. The repository includes the [English store listing](README.txt), its [Dutch localization](README.nl.txt), and the [submission background and review instructions](ATHOM-REVIEW.md).

This is a community integration. For support, contact [info@tielemanbeheer.nl](mailto:info@tielemanbeheer.nl) or open a [GitHub issue](https://github.com/matiediep/watts-vision-v1-homey/issues). Include your Homey model, Watts central unit model, firmware version, and any relevant error message. Keep account credentials out of issue reports.

## Maintenance and releases

For every change, check whether the GitHub README, installation instructions, release notes, or Homey store and review texts need to be updated. Check the version numbers and links in any affected text.

Before tagging a release, make sure the app manifest, package metadata, changelog, tag, ZIP filename, and README download link all refer to the same version. After publication, open the GitHub release page and download the ZIP using the README link. Check the Homey Test link separately if the change affects the Homey release.
