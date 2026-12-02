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
  const [loading, setLoading] = useState(false);

  const submit = async () => {
    setLoading(true);
    try {
      const endpoint = isRegister ? '/auth/register' : '/auth/login';
      const { data } = await api.post(endpoint, form);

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

        <button onClick={submit} disabled={loading} className={styles.submit}>
          {loading ? 'جاري...' : isRegister ? 'إنشاء الحساب' : 'تسجيل الدخول'}
        </button>

        <button onClick={() => setIsRegister(!isRegister)} className={styles.switchMode}>
          {isRegister ? 'لديك حساب؟ سجل الدخول' : 'ليس لديك حساب؟ سجل الآن'}
        </button>
      </div>
    </main>
  );
}
