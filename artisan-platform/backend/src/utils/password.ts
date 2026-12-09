// قواعد كلمة المرور: 8 خانات على الأقل، فيها حرف ورقم ورمز.
export function passwordProblem(password: unknown): string | null {
  const value = typeof password === 'string' ? password : '';
  if (value.length < 8) return 'كلمة المرور يجب أن تكون 8 خانات على الأقل';
  if (value.length > 128) return 'كلمة المرور طويلة جداً';
  if (!/\p{L}/u.test(value)) return 'كلمة المرور يجب أن تحتوي على حرف واحد على الأقل';
  if (!/\p{N}/u.test(value)) return 'كلمة المرور يجب أن تحتوي على رقم واحد على الأقل';
  if (!/[^\p{L}\p{N}\s]/u.test(value)) return 'كلمة المرور يجب أن تحتوي على رمز واحد على الأقل مثل ! @ # $';
  return null;
}
