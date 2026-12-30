package VacuumBattery {
    doc /* Small teaching example. All numbers are invented.
         * It shows a requirement that a run can break: change returnAt and try again. */

    private import ScalarValues::*;

    part def Robot {
        attribute charge : Real default := 60 { doc /* Battery charge in percent. */ }
        attribute returnAt : Real default := 15 { doc /* Below this charge the robot drives home. */ }
        attribute dirt : Integer default := 6 { doc /* Dirty spots left in the room. */ }

        action cleanRoom {
            doc /* Clean until the room is done or the battery gets low, then drive home. */

            first start;
            then merge nextSpot;
            then action cleanSpot {
                doc /* One spot costs 12 % charge. */
                assign charge := charge - 12;
                assign dirt := dirt - 1;
            }
            then decide;
                if charge < returnAt then driveHome;
                if dirt <= 0 then driveHome;
                else nextSpot;

            action driveHome {
                doc /* The way home costs 5 % charge. */
                assign charge := charge - 5;
            }
            then done;
        }
    }

    requirement def BatteryReserve {
        doc /* The robot shall never drop below 10 % charge. */
        subject robot : Robot;
        attribute minimum : Real = 10;
        require constraint { robot.charge >= minimum }
    }

    part vacuum : Robot;
    requirement reserve : BatteryReserve;
    satisfy reserve by vacuum;

    // Tests: run the behavior from other start values. The requirement has to hold at every step.

    verification earlyReturn {
        doc /* Returning at 25 % leaves enough charge for the way home. */
        subject robot : Robot { attribute :>> returnAt := 25; }
        objective { verify reserve; }
        perform robot.cleanRoom;
    }

    verification lateReturn {
        doc /* Returning at 15 % is too late. This test fails, and that is the point. */
        subject robot : Robot { attribute :>> returnAt := 15; }
        objective { verify reserve; }
        perform robot.cleanRoom;
    }
}
