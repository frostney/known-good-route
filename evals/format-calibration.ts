import { calibrationFile, formatCalibration, writeCalibration } from "./judge.ts";

// Writes calibration.json back in the form its writers produce. Run it after
// adding or editing entries by hand or with another tool.
const text = await Bun.file(calibrationFile).text();
if (text === formatCalibration(JSON.parse(text))) console.log("calibration.json is already formatted");
else {
  await writeCalibration(JSON.parse(text));
  console.log("Formatted calibration.json");
}
