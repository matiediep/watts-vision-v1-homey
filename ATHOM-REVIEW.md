# Watts Vision V1 — Homey App Store submission

For support, contact info@tielemanbeheer.nl.

Watts Vision V1 brings Homey Pro support to existing installations with the **BT-CT02-RF central unit**. Watts directs owners of this unit to `smarthome.wattselectronics.com` for the original Watts Vision service. The integration signs in with that original account and adds the room thermostats connected to the central unit as individual devices in Homey.

The BT-CT02-RF has been used for years for room-by-room control in underfloor heating installations, including systems with a heat pump. The [official Watts Vision Plus app for Homey](https://homey.app/en-us/app/com.watts.visionplus/) requires an account for the newer service. A BT-CT02-RF still linked to the original V1 service cannot be paired through that app. Watts Vision V1 lets those owners connect their existing room thermostats to Homey Pro. Compatibility with other central units on the original service remains unverified. [Watts documentation for heat-pump and CT02-RF integration](https://www.watts.eu/en/products/eu/smart-home-and-controls/vision-wireless/heat-cool-module-bt-hcm02-rf)

An earlier community integration also targets the BT-CT02-RF. Its [Homey Test page](https://homey.app/en-nl/app/com.watts.vision/test/) showed version 1.7.5 on 29 November 2026, while its regular store page returned HTTP 404. On 27 November, a BT-CT02-RF owner reported that version 1.7.5 failed to pair with “Not authenticated”, even though the same credentials worked in the original Watts web portal. That report establishes a pairing failure for that installation. [Homey Community report](https://community.homey.app/t/app-for-watts-vision/5959/59)

Users can read room and target temperatures, see heating activity and low-battery warnings, and change the target temperature and operating mode per room. Flows can schedule a holiday for the installation or react when a thermostat becomes unavailable or reports the same measured temperature for 24 hours. The app uses the password during sign-in and stores the email address and a renewable Watts session in Homey app settings. It connects directly to Watts over HTTPS. The default polling interval is 15 minutes.

## Review setup

Use a Homey Pro and a BT-CT02-RF linked to an original Watts Vision account, with at least one room thermostat paired to the central unit. Choose **Add device → Watts Vision V1**, sign in with the original account and select a thermostat. Compare the room temperature with the Watts portal, then change the target temperature in Homey and confirm that it reaches Watts.

Version 0.1.17 migrated an existing Homey Pro installation with ten paired thermostats to a renewable session. All ten thermostats were available and reported a temperature after restarting the app. The configuration endpoint returns the email address, polling interval and connection status. The notification cards were verified on that Homey, and the trigger logic was tested with simulated readings and connection errors. Fresh pairing on a separate installation and physical execution of a complete holiday schedule still need verification.

[Watts BT-CT02-RF manual, remote control section](https://www.watts.eu/dfsmedia/0533DBBA-1771-4B1A-B581-AB07A4CBB521/639420-source/638416451320000000/mub_bt_ct02_rf_wifi_sw301_en_nl_pplimw15223da_253.pdf#page=7)

## Related community work

See the [earlier community integration's source and documentation](https://github.com/idleprocess-zero/watts-vision-homey-app). This repository provides the source and installation instructions for the separate integration focused on the original Watts Vision cloud.
