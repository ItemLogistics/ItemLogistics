// The user guide page: loaded right after the frame of the guide (server/src/pages/user-guide.ts).
// A link to a part of the guide, such as /UserGuide#phone-app, opens that part.
if (/^#[\w-]+$/.test(location.hash)) document.querySelector('.user-guide-frame').src = '/guide/index.html' + location.hash;
