export { regionalConditionsLayers } from '../shared/regional-conditions.mjs';

export const officialConditionsLinks = [
  {
    id: 'melbourne-rain-radar', title: 'Melbourne rain radar', topic: 'Environment', officialLink: true,
    keywords: 'weather rain precipitation storm bureau bom',
    sourceUrl: 'https://www.bom.gov.au/weather-and-climate/rain-radar-and-weather-maps?radar=2-melbourne-(laverton)',
  },
  {
    id: 'swimming-conditions', title: 'Bay and Yarra swimming conditions', topic: 'Environment', officialLink: true,
    keywords: 'swimming beach water quality port phillip yarra watch epa',
    sourceUrl: 'https://www.epa.vic.gov.au/check-air-and-water-quality?site=water%7CSandridge&tab=map',
  },
];
