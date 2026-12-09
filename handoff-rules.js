export function handoffReason(text) {
  const normalizedText = text.toLocaleLowerCase('ru');

  // Оскорбление переводим человеку, только если оно направлено на вуз.
  const mentionsUniversity = /университет|универ|(?:^|[^а-яё])вуз(?:$|[^а-яё])|институт|академи|при[её]мн[а-яё]* комисси/u.test(normalizedText);
  const containsProfanity = /ху[йеяё]|пизд|[её]б(?:ан|ат|уч|ну|л)|(?:за|на|вы|про|от|у)[её]б|бляд|блят|нахуй|нахер|сука|говно|дерьмо/u.test(normalizedText);
  if (mentionsUniversity && containsProfanity) return 'abuse';

  // Слов «хочу» и «специалист» по отдельности недостаточно: посетитель может
  // спрашивать о профессии специалиста, не запрашивая живого сотрудника.
  const mentionsSpecialist = /оператор|специалист|поддержк|сотрудник|человек/u.test(normalizedText);
  const requestsContact = /позов|приглас|соедин|переключ|передай|передать|поговор|связаться|свяж|обрат(?:ись|итесь|иться)/u.test(normalizedText);
  const asksForPerson = /(?:хочу|нужен|нужна|можно|дайте)\s+(?:(?:живого|живую|живым)\s+)?(?:оператор|специалист|поддержк|сотрудник|человек)/u.test(normalizedText);
  if (mentionsSpecialist && (requestsContact || asksForPerson)) return 'request';
  return null;
}
