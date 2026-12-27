// The theater comes in two looks with the same seats and the same screen: Ciru, a starship auditorium, and Plain, a red velvet cinema.
export const SETUP = window.SETUP;
const look = await import(`./looks/${SETUP.look === 'plain' ? 'plain' : 'ciru'}.js`);
export const { EYE, SEAT_X, SCREEN_Z, SCREEN_BOTTOM, COLORS, UI, buildRoom, buildPerson } = look;
