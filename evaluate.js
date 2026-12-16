import { processedImage } from './server.js';
import { scoreSamples } from './samples.js';
import { getSurveyProvider } from './providers.js';

const results = await scoreSamples(processedImage, getSurveyProvider(process.env.LLM_PROVIDER));
const ratio = ({ correct, total }) => correct + '/' + total + ' (' + Math.round(100 * correct / total) + '%)';
console.log('Synthetic homes: ' + results.homes.length);
console.log('Field agreement (mapped subset): ' + ratio(results.fields));
console.log('Technical photo quality vs reference labels: ' + ratio(results.photos));
for (const home of results.homes) {
  for (const check of home.checks.filter(check => !check.correct)) {
    console.log(home.id + ' ' + check.fieldId + ': expected ' + JSON.stringify(check.expected) + ', got ' + JSON.stringify(check.actual));
  }
}
