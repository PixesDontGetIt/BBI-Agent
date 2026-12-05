export function handoffReason(text) {
  const lower = text.toLocaleLowerCase('ru');
  const university = /университет|универ|(?:^|[^а-яё])вуз(?:$|[^а-яё])|институт|академи|при[её]мн[а-яё]* комисси/u.test(lower);
  const profanity = /ху[йеяё]|пизд|[её]б(?:ан|ат|уч|ну|л)|(?:за|на|вы|про|от|у)[её]б|бляд|блят|нахуй|нахер|сука|говно|дерьмо/u.test(lower);
  if (university && profanity) return 'abuse';

  const person = /оператор|специалист|поддержк|сотрудник|человек/u.test(lower);
  const request = /позов|приглас|соедин|переключ|переда|обрат|поговор|связ|хочу|нужен|нужна|можно|дайт/u.test(lower);
  if (person && request) return 'request';
  return null;
}
