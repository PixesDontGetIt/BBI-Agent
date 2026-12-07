export function handoffReason(text) {
  const normalizedText = text.toLocaleLowerCase('ru');

  // Оскорбление переводим человеку, только если оно направлено на вуз.
  const mentionsUniversity = /университет|универ|(?:^|[^а-яё])вуз(?:$|[^а-яё])|институт|академи|при[её]мн[а-яё]* комисси/u.test(normalizedText);
  const containsProfanity = /ху[йеяё]|пизд|[её]б(?:ан|ат|уч|ну|л)|(?:за|на|вы|про|от|у)[её]б|бляд|блят|нахуй|нахер|сука|говно|дерьмо/u.test(normalizedText);
  if (mentionsUniversity && containsProfanity) return 'abuse';

  // Для обычной передачи нужен и адресат, и просьба связаться с ним.
  const mentionsSpecialist = /оператор|специалист|поддержк|сотрудник|человек/u.test(normalizedText);
  const requestsContact = /позов|приглас|соедин|переключ|переда|обрат|поговор|связ|хочу|нужен|нужна|можно|дайт/u.test(normalizedText);
  if (mentionsSpecialist && requestsContact) return 'request';
  return null;
}
