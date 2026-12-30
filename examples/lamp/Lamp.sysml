package Lamp {
    doc /* Battery, button, LED. All numbers are assumptions until measured. */
    private import ScalarValues::*;

    attribute def ButtonPressed;

    part def Battery { attribute voltage : Real := 3.0; }
    part def Button;
    part def Led { attribute isOn : Boolean := false; }

    part def LampSystem {
        part battery : Battery;
        part button : Button;
        part led : Led;

        state lampStates {
            entry; then off;

            state off {
                entry action { assign led.isOn := false; }
            }
            state on {
                entry action { assign led.isOn := true; }
            }

            transition switchOn first off
                accept ButtonPressed if battery.voltage >= 2.0
                then on;
            transition switchOff first on
                accept ButtonPressed
                then off;
            transition timeout first on
                accept after 10 [SI::s]
                then off;
        }
    }

    requirement def NoLightOnLowBattery {
        doc /* The LED shall be off when the battery is below 2.0 V. */
        subject lamp : LampSystem;
        require constraint { not lamp.led.isOn or lamp.battery.voltage >= 2.0 }
    }

    part lamp : LampSystem;
    requirement batteryProtection : NoLightOnLowBattery;
    satisfy batteryProtection by lamp;
}
