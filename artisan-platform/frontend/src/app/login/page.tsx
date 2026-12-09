'use client';
import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { api } from '@/lib/api';
import { useToast } from '@/components/Toast';
import styles from './page.module.css';

export default function LoginPage() {
  const router = useRouter();
  const toast = useToast();
  const [isRegister, setIsRegister] = useState(false);
  const [form, setForm] = useState({ fullName: '', phone: '', password: '', role: 'CLIENT' });
  const [confirmPassword, setConfirmPassword] = useState('');
  const [loading, setLoading] = useState(false);

  // نفس قواعد السيرفر: 8 خانات على الأقل، وحرف ورقم ورمز.
  const rules = [
    { ok: form.password.length >= 8, label: '8 خانات على الأقل' },
    { ok: /\p{L}/u.test(form.password), label: 'حرف واحد على الأقل' },
    { ok: /\p{N}/u.test(form.password), label: 'رقم واحد على الأقل' },
    { ok: /[^\p{L}\p{N}\s]/u.test(form.password), label: 'رمز واحد على الأقل مثل ! @ # $' },
  ];
  const passwordOk = rules.every((rule) => rule.ok);
  const confirmOk = confirmPassword.length > 0 && confirmPassword === form.password;

  const submit = async () => {
    if (isRegister) {
      if (!passwordOk) {
        toast('كلمة المرور لازم يكون فيها حروف وأرقام ورموز، و8 خانات على الأقل', 'error');
        return;
      }
      if (!confirmOk) {
        toast('كلمة المرور وتأكيدها غير متطابقين', 'error');
        return;
      }
    }
    setLoading(true);
    try {
      const endpoint = isRegister ? '/auth/register' : '/auth/login';
      const body = isRegister ? { ...form, confirmPassword } : { phone: form.phone, password: form.password };
      const { data } = await api.post(endpoint, body);

      // حفظ التوكن في المتصفح
      localStorage.setItem('token', data.token);
      localStorage.setItem('user', JSON.stringify(data.user));

      toast(isRegister ? 'تم إنشاء الحساب بنجاح' : 'تم تسجيل الدخول بنجاح');
      if (data.user.role === 'ADMIN') router.push('/admin');
      else if (data.user.role === 'ARTISAN') router.push('/artisan-dashboard');
      else router.push('/');
    } catch (err: any) {
      toast(err.response?.data?.error || 'حدث خطأ، حاول تاني', 'error');
    } finally {
      setLoading(false);
    }
  };

  return (
    <main className={styles.loginPage} dir="rtl">
      <div className={styles.card}>
        {/* شعار المنصة */}
        <div className={styles.brandRow}>
          <span className={styles.brandMark}>A</span>
          <span>
            <strong className={styles.brandName}>Artisan</strong>
            <span className={styles.brandCaption}>حرفيون بثقة وأمان</span>
          </span>
        </div>

        <h1 className={styles.title}>{isRegister ? 'إنشاء حساب جديد' : 'تسجيل الدخول'}</h1>
        <p className={styles.subtitle}>
          {isRegister ? 'املأ بياناتك وابدأ معنا في دقيقة' : 'أدخل بياناتك للمتابعة إلى حسابك'}
        </p>

        {isRegister && (
          <>
            <label className={styles.label} htmlFor="fullName">الاسم الكامل</label>
            <input
              id="fullName"
              type="text"
              placeholder="مثال: محمد عثمان"
              value={form.fullName}
              onChange={(e) => setForm({ ...form, fullName: e.target.value })}
              className={styles.input}
            />

            <span className={styles.label}>نوع الحساب</span>
            <div className={styles.roleToggle}>
              <button
                type="button"
                onClick={() => setForm({ ...form, role: 'CLIENT' })}
                className={`${styles.roleOption} ${form.role === 'CLIENT' ? styles.roleActive : ''}`}
              >
                عميل
              </button>
              <button
                type="button"
                onClick={() => setForm({ ...form, role: 'ARTISAN' })}
                className={`${styles.roleOption} ${form.role === 'ARTISAN' ? styles.roleActive : ''}`}
              >
                حرفي
              </button>
            </div>
          </>
        )}

        <label className={styles.label} htmlFor="phone">رقم الهاتف</label>
        <input
          id="phone"
          type="tel"
          placeholder="09XXXXXXXX"
          value={form.phone}
          onChange={(e) => setForm({ ...form, phone: e.target.value })}
          className={styles.input}
        />

        <label className={styles.label} htmlFor="password">كلمة المرور</label>
        <input
          id="password"
          type="password"
          placeholder="••••••••"
          value={form.password}
          onChange={(e) => setForm({ ...form, password: e.target.value })}
          className={styles.input}
        />

        {isRegister && (
          <>
            <ul className={styles.rules}>
              {rules.map((rule) => (
                <li key={rule.label} className={rule.ok ? styles.ruleOk : styles.ruleBad}>
                  {rule.ok ? '✓' : '○'} {rule.label}
                </li>
              ))}
            </ul>

            <label className={styles.label} htmlFor="confirmPassword">تأكيد كلمة المرور</label>
            <input
              id="confirmPassword"
              type="password"
              placeholder="••••••••"
              value={confirmPassword}
              onChange={(e) => setConfirmPassword(e.target.value)}
              className={styles.input}
            />
            {confirmPassword.length > 0 && (
              <p className={confirmOk ? styles.ruleOk : styles.ruleBad}>
                {confirmOk ? '✓ كلمتا المرور متطابقتان' : '✗ كلمتا المرور غير متطابقتين'}
              </p>
            )}
          </>
        )}

        <button
          onClick={submit}
          disabled={loading || (isRegister && (!passwordOk || !confirmOk))}
          className={styles.submit}
        >
          {loading ? 'جاري...' : isRegister ? 'إنشاء الحساب' : 'تسجيل الدخول'}
        </button>

        <button onClick={() => setIsRegister(!isRegister)} className={styles.switchMode}>
          {isRegister ? 'لديك حساب؟ سجل الدخول' : 'ليس لديك حساب؟ سجل الآن'}
        </button>
      </div>
    </main>
  );
}
