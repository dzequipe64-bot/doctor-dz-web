'use client';

import { createContext, Fragment, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';
import { cloneElement, isValidElement } from 'react';

export type DoctorLocale = 'ar' | 'fr' | 'en';

const storageKey = 'doctor-portal-locale';

const translations: Record<string, [string, string, string]> = {
  'Navigation': ['التنقل', 'Navigation', 'Navigation'],
  'Tableau de bord': ['لوحة التحكم', 'Tableau de bord', 'Dashboard'],
  'Rendez-vous': ['المواعيد', 'Rendez-vous', 'Appointments'],
  'Mes rendez-vous': ['مواعيدي الخاصة', 'Mes rendez-vous', 'My appointments'],
  'Mes patients': ['مرضاي', 'Mes patients', 'My patients'],
  'Dossier patient': ['ملف المريض', 'Dossier patient', 'Patient record'],
  'Ordonnance': ['وصفة طبية', 'Ordonnance', 'Prescription'],
  'Analyses': ['التحاليل', 'Analyses', 'Lab results'],
  'Imagerie': ['الأشعة', 'Imagerie', 'Imaging'],
  'Références': ['الإحالات', 'Références', 'Referrals'],
  'Messages': ['الرسائل', 'Messages', 'Messages'],
  'Notifications': ['الإشعارات', 'Notifications', 'Notifications'],
  'Statistiques': ['الإحصائيات', 'Statistiques', 'Statistics'],
  'Profil professionnel': ['الملف المهني', 'Profil professionnel', 'Professional profile'],
  'Cabinet': ['العيادة', 'Cabinet', 'Clinic'],
  'Équipe du cabinet': ['فريق العيادة', 'Équipe du cabinet', 'Clinic staff'],
  'Navigation principale de l’espace médecin': ['التنقل الرئيسي لمساحة الطبيب', 'Navigation principale de l’espace médecin', 'Main doctor navigation'],
  'Navigation de l’espace médecin': ['التنقل في مساحة الطبيب', 'Navigation de l’espace médecin', 'Doctor workspace navigation'],
  'التنقل الرئيسي لمساحة الطبيب': ['التنقل الرئيسي لمساحة الطبيب', 'Navigation principale de l’espace médecin', 'Main doctor navigation'],
  'توسيع القائمة الجانبية': ['توسيع القائمة الجانبية', 'Développer la barre latérale', 'Expand sidebar'],
  'طي القائمة الجانبية': ['طي القائمة الجانبية', 'Réduire la barre latérale', 'Collapse sidebar'],
  'توسيع القائمة': ['توسيع القائمة', 'Développer le menu', 'Expand menu'],
  'طي القائمة': ['طي القائمة', 'Réduire le menu', 'Collapse menu'],
  'رعاية بموافقة المريض': ['رعاية بموافقة المريض', 'Des soins avec le consentement du patient', 'Care with patient consent'],
  'مساحة الطبيب · الرعاية بموافقة المريض': ['مساحة الطبيب · الرعاية بموافقة المريض', 'Espace médecin · des soins avec le consentement du patient', 'Doctor workspace · care with patient consent'],
  'مرحباً، د.': ['مرحباً، د.', 'Bonjour, Dr', 'Welcome, Dr.'],
  'يلزم تسجيل الدخول': ['يلزم تسجيل الدخول', 'Connexion requise', 'Sign-in required'],
  'الانتقال إلى تسجيل الدخول': ['الانتقال إلى تسجيل الدخول', 'Se connecter', 'Go to sign in'],
  'سجّل الدخول بحساب طبيب موثّق لفتح مساحة العمل.': ['سجّل الدخول بحساب طبيب موثّق لفتح مساحة العمل.', 'Connectez-vous avec un compte médecin vérifié pour accéder à votre espace de travail.', 'Sign in with a verified doctor account to open your workspace.'],
  'صلاحيات محدودة': ['صلاحيات محدودة', 'Accès limité', 'Limited permissions'],
  'موظفو العيادة': ['موظفو العيادة', 'Équipe du cabinet', 'Clinic staff'],
  'صلاحية الموظف الحالية تقتصر على عرض المواعيد وتأكيدها أو إلغائها. لا تمنح وصولاً إلى الملفات الطبية أو التشخيصات أو الوصفات.': ['صلاحية الموظف الحالية تقتصر على عرض المواعيد وتأكيدها أو إلغائها. لا تمنح وصولاً إلى الملفات الطبية أو التشخيصات أو الوصفات.', 'Les membres de l’équipe peuvent consulter, confirmer ou annuler les rendez-vous. Ils n’ont pas accès aux dossiers médicaux, diagnostics ou ordonnances.', 'Staff can view, confirm, or cancel appointments only. They cannot access medical records, diagnoses, or prescriptions.'],
  'دعوة موظف': ['دعوة موظف', 'Inviter un membre', 'Invite staff member'],
  'البريد الإلكتروني للموظف': ['البريد الإلكتروني للموظف', 'E-mail du membre', 'Staff email'],
  'جارٍ الإنشاء…': ['جارٍ الإنشاء…', 'Création…', 'Creating…'],
  'إنشاء دعوة': ['إنشاء دعوة', 'Créer une invitation', 'Create invitation'],
  'أعضاء العيادة': ['أعضاء العيادة', 'Membres du cabinet', 'Clinic members'],
  'لا يوجد موظفون مرتبطون بالعيادة حالياً.': ['لا يوجد موظفون مرتبطون بالعيادة حالياً.', 'Aucun membre n’est associé à ce cabinet pour le moment.', 'No staff members are linked to this clinic yet.'],
  'إيقاف العضوية': ['إيقاف العضوية', 'Révoquer l’accès', 'Revoke access'],
  'تنظيم المواعيد فقط': ['تنظيم المواعيد فقط', 'Gestion des rendez-vous uniquement', 'Appointment management only'],
  'نشطة': ['نشطة', 'Active', 'Active'],
  'موقوفة': ['موقوفة', 'Révoquée', 'Revoked'],
  'العربية': ['العربية', 'Arabe', 'Arabic'],
  'Français': ['Français', 'Français', 'French'],
  'English': ['الإنجليزية', 'Anglais', 'English'],
  'لغة الواجهة': ['لغة الواجهة', 'Langue de l’interface', 'Interface language'],
  'Données médicales, avec votre accord': ['بيانات طبية بإذنك', 'Données médicales, avec votre accord', 'Medical data, with your consent'],
  'Accueil Doctor DZ': ['الرئيسية · Doctor DZ', 'Accueil Doctor DZ', 'Doctor DZ home'],
  'Commander à la pharmacie': ['الطلب من الصيدلية', 'Commander à la pharmacie', 'Order from pharmacy'],
  'Laboratoire': ['المختبر', 'Laboratoire', 'Laboratory'],
  'Pharmacies': ['الصيدليات', 'Pharmacies', 'Pharmacies'],
  'Espace pharmacie': ['مساحة الصيدلية', 'Espace pharmacie', 'Pharmacy workspace'],
  'Radiologie': ['الأشعة', 'Radiologie', 'Radiology'],
  'Fermer': ['إغلاق', 'Fermer', 'Close'],
  'Menu': ['القائمة', 'Menu', 'Menu'],
  'Votre espace de travail': ['مساحة عملك', 'Votre espace de travail', 'Your workspace'],
  'Bonjour Dr.': ['مرحباً د.', 'Bonjour Dr.', 'Welcome, Dr.'],
  'Un aperçu clair de votre agenda, de vos rendez-vous et des informations partagées avec vous.': ['نظرة واضحة على جدولك ومواعيدك والمعلومات التي تمت مشاركتها معك.', 'Un aperçu clair de votre agenda, de vos rendez-vous et des informations partagées avec vous.', 'A clear overview of your schedule, appointments, and information shared with you.'],
  'Ouvrir un dossier patient': ['فتح ملف مريض', 'Ouvrir un dossier patient', 'Open patient record'],
  'Rédiger une ordonnance': ['كتابة وصفة طبية', 'Rédiger une ordonnance', 'Write a prescription'],
  'Illustration de l’espace médecin Doctor DZ': ['رسم توضيحي لمساحة الطبيب Doctor DZ', 'Illustration de l’espace médecin Doctor DZ', 'Doctor DZ workspace illustration'],
  'Espace médecin': ['مساحة الطبيب', 'Espace médecin', 'Doctor workspace'],
  'Indicateurs': ['المؤشرات', 'Indicateurs', 'Metrics'],
  'Indicateurs ': ['المؤشرات ', 'Indicateurs ', 'Metrics '],
  'Rendez-vous ': ['المواعيد ', 'Rendez-vous ', 'Appointments '],
  'aujourd’hui': ['اليوم', 'aujourd’hui', 'today'],
  'Selon votre agenda': ['وفقاً لجدولك', 'Selon votre agenda', 'From your schedule'],
  'Demandes en attente de votre décision': ['طلبات بانتظار قرارك', 'Demandes en attente de votre décision', 'Requests awaiting your decision'],
  'Horaires de rendez-vous écoulés': ['مواعيد انتهى وقتها', 'Créneaux de rendez-vous écoulés', 'Elapsed appointment times'],
  'Calculé depuis l’agenda ; ne confirme pas la présence du patient.': ['محسوب من جدول المواعيد؛ ولا يؤكد حضور المريض.', 'Calculé à partir de l’agenda ; ne confirme pas la présence du patient.', 'Calculated from the schedule; does not confirm patient attendance.'],
  'Résultats à examiner': ['نتائج بانتظار المراجعة', 'Résultats à examiner', 'Results to review'],
  'Ouvrir les analyses': ['فتح التحاليل', 'Ouvrir les analyses', 'Open lab results'],
  'Votre agenda': ['جدولك', 'Votre agenda', 'Your schedule'],
  'Votre programme': ['برنامجك', 'Votre programme', 'Your schedule'],
  'Le programme ': ['برنامج ', 'Le programme ', 'Schedule for '],
  'Chargement…': ['جارٍ التحميل…', 'Chargement…', 'Loading…'],
  'Chargement de l’agenda…': ['جارٍ تحميل الجدول…', 'Chargement de l’agenda…', 'Loading schedule…'],
  'Réessayer': ['إعادة المحاولة', 'Réessayer', 'Try again'],
  'Actualiser': ['تحديث', 'Actualiser', 'Refresh'],
  'Les données du tableau sont indisponibles.': ['بيانات لوحة التحكم غير متاحة.', 'Les données du tableau sont indisponibles.', 'Dashboard data is unavailable.'],
  'Aperçu des rendez-vous indisponible pour le moment.': ['معاينة المواعيد غير متاحة حالياً.', 'Aperçu des rendez-vous indisponible pour le moment.', 'Appointment overview is currently unavailable.'],
  'Patient — accès limité': ['مريض — وصول محدود', 'Patient — accès limité', 'Patient — limited access'],
  'À distance': ['عن بُعد', 'À distance', 'Remote'],
  'Au cabinet': ['في العيادة', 'Au cabinet', 'In clinic'],
  'Aucun rendez-vous prévu ': ['لا توجد مواعيد مقررة ', 'Aucun rendez-vous prévu ', 'No appointments scheduled '],
  'Les indicateurs et les rendez-vous reflètent les données disponibles dans votre espace.': ['تعكس المؤشرات والمواعيد البيانات المتاحة في مساحتك.', 'Les indicateurs et les rendez-vous reflètent les données disponibles dans votre espace.', 'Metrics and appointments reflect the data available in your workspace.'],
  'Espace résultats': ['مساحة النتائج', 'Espace résultats', 'Results workspace'],
  'Examiner les résultats partagés': ['مراجعة النتائج المشتركة', 'Examiner les résultats partagés', 'Review shared results'],
  'Accéder aux analyses': ['الانتقال إلى التحاليل', 'Accéder aux analyses', 'Go to lab results'],
  'Accès direct': ['وصول سريع', 'Accès direct', 'Quick access'],
  'Vos outils': ['أدواتك', 'Vos outils', 'Your tools'],
  'En attente': ['بانتظار التأكيد', 'En attente', 'Pending'],
  'Confirmé': ['مؤكد', 'Confirmé', 'Confirmed'],
  'À confirmer': ['بانتظار التأكيد', 'À confirmer', 'Awaiting confirmation'],
  'Refusé': ['مرفوض', 'Refusé', 'Declined'],
  'Annulé': ['ملغى', 'Annulé', 'Cancelled'],
  'Terminé': ['مكتمل', 'Terminé', 'Completed'],
  'Absent': ['لم يحضر', 'Absent', 'No-show'],
  'عرض مشاركة الطبيب': ['مساحة الطبيب', 'Espace médecin', 'Doctor workspace'],
  'الاشتراك والأسعار': ['الاشتراك والأسعار', 'Abonnement et tarifs', 'Subscription & pricing'],
  'ملفي التعريفي': ['ملفي التعريفي', 'Mon profil public', 'My public profile'],
  'حسابي': ['حسابي', 'Mon compte', 'My account'],
  'الدليل المهني': ['الدليل المهني', 'Annuaire professionnel', 'Professional directory'],
  'شعار العيادة': ['شعار العيادة', 'Logo du cabinet', 'Clinic logo'],
  'تسجيل الخروج': ['تسجيل الخروج', 'Déconnexion', 'Sign out'],
  'جارٍ تسجيل الخروج…': ['جارٍ تسجيل الخروج…', 'Déconnexion…', 'Signing out…'],
  'هل تريد تسجيل الخروج؟ لن يُحذف حسابك أو بياناتك.': ['هل تريد تسجيل الخروج؟ لن يُحذف حسابك أو بياناتك.', 'Voulez-vous vous déconnecter ? Votre compte et vos données ne seront pas supprimés.', 'Sign out? Your account and data will not be deleted.'],
  'تعذر تسجيل الخروج الآن. أعد المحاولة.': ['تعذر تسجيل الخروج الآن. أعد المحاولة.', 'Impossible de se déconnecter. Réessayez.', 'Could not sign out. Please try again.'],
  'ملفي الطبي': ['ملفي الطبي', 'Mon dossier médical', 'My medical record'],
  'طلب من صيدلية': ['الطلب من الصيدلية', 'Commander à la pharmacie', 'Order from pharmacy'],
  'استقبال المختبر': ['المختبر', 'Laboratoire', 'Laboratory'],
  'مساحة الصيدلية': ['مساحة الصيدلية', 'Espace pharmacie', 'Pharmacy workspace'],
  'مركز الأشعة': ['مركز الأشعة', 'Centre de radiologie', 'Radiology center'],
  'فريق العيادة': ['فريق العيادة', 'Équipe du cabinet', 'Clinic staff'],
  'إعدادات مساحة الطبيب': ['إعدادات مساحة الطبيب', 'Paramètres de l’espace médecin', 'Doctor workspace settings'],
  'إدارة العيادة': ['إدارة العيادة', 'Gestion du cabinet', 'Clinic management'],
  'لا توجد رسائل بعد': ['لا توجد رسائل بعد', 'Aucun message pour le moment', 'No messages yet'],
  'اختر محادثة لعرض الرسائل.': ['اختر محادثة لعرض الرسائل.', 'Sélectionnez une conversation pour afficher les messages.', 'Select a conversation to view messages.'],
  'لا توجد محادثات في هذه المحادثة.': ['لا توجد رسائل في هذه المحادثة.', 'Aucun message dans cette conversation.', 'No messages in this conversation.'],
  'جارٍ التحقق من الحساب المهني…': ['جارٍ التحقق من الحساب المهني…', 'Vérification du compte professionnel…', 'Verifying professional account…'],
  'du jour': ['اليوم', 'du jour', 'today'],
  'إمضاء الطبيب': ['توقيع الطبيب', 'Signature du médecin', 'Doctor signature'],
  'تحديد كمقروء': ['تحديد كمقروء', 'Marquer comme lu', 'Mark as read'],
  'فتح مساحة الطبيب': ['فتح مساحة الطبيب', 'Ouvrir l’espace médecin', 'Open doctor workspace'],
  'لا توجد إشعارات حالياً.': ['لا توجد إشعارات حالياً.', 'Aucune notification pour le moment.', 'No notifications at this time.'],
  'لا توجد إحالات واردة نشطة بموافقة المريض.': ['لا توجد إحالات واردة نشطة بموافقة المريض.', 'Aucune référence entrante active avec le consentement du patient.', 'No active incoming referrals with patient consent.'],
  'لا توجد إحالات صادرة.': ['لا توجد إحالات صادرة.', 'Aucune référence envoyée.', 'No outgoing referrals.'],
  'إحالة بين أطباء موثّقين': ['إحالة بين أطباء موثّقين', 'Référence entre médecins vérifiés', 'Referral between verified doctors'],
  'إنشاء إحالة': ['إنشاء إحالة', 'Créer une référence', 'Create referral'],
  'الإحالات الواردة': ['الإحالات الواردة', 'Références reçues', 'Incoming referrals'],
  'الإحالات الصادرة': ['الإحالات الصادرة', 'Références envoyées', 'Outgoing referrals'],
  'الأولوية حسب تقييمك': ['الأولوية حسب تقييمك', 'Priorité selon votre évaluation', 'Priority based on your assessment'],
  'ملخص الحالة المصرح بمشاركته': ['ملخص الحالة المصرح بمشاركته', 'Résumé du cas autorisé au partage', 'Case summary approved for sharing'],
  'إرسال الإحالة': ['إرسال الإحالة', 'Envoyer la référence', 'Send referral'],
  'جارٍ الإرسال…': ['جارٍ الإرسال…', 'Envoi…', 'Sending…'],
  'سبب الإحالة': ['سبب الإحالة', 'Motif de la référence', 'Referral reason'],
  'التخصص المطلوب': ['التخصص المطلوب', 'Spécialité demandée', 'Requested specialty'],
  'رمز إحالة المريض للطبيب المستقبِل': ['رمز إحالة المريض للطبيب المستقبِل', 'Code de référence du patient pour le médecin destinataire', 'Patient referral code for receiving doctor'],
  'الأولوية:': ['الأولوية:', 'Priorité :', 'Priority:'],
  'من:': ['من:', 'De :', 'From:'],
  'إلى:': ['إلى:', 'À :', 'To:'],
  'قبول الإحالة': ['قبول الإحالة', 'Accepter la référence', 'Accept referral'],
  'رفض الإحالة': ['رفض الإحالة', 'Refuser la référence', 'Decline referral'],
  'ملاحظة اختيارية للطبيب المُحيل': ['ملاحظة اختيارية للطبيب المُحيل', 'Note facultative pour le médecin référent', 'Optional note to referring doctor'],
  'ملاحظة للطبيب المُحيل': ['ملاحظة للطبيب المُحيل', 'Note pour le médecin référent', 'Note to referring doctor'],
  'الإحالة': ['الإحالة', 'Référence', 'Referral'],
  'مقبولة': ['مقبولة', 'Acceptée', 'Accepted'],
  'بانتظار رد الطبيب': ['بانتظار رد الطبيب', 'En attente de la réponse du médecin', 'Awaiting doctor response'],
  'ألغى المريض الإذن': ['ألغى المريض الإذن', 'Le patient a révoqué son autorisation', 'Patient revoked authorization'],
  'عادية': ['عادية', 'Normale', 'Routine'],
  'عاجلة': ['عاجلة', 'Urgente', 'Urgent'],
  'استعجالية — حسب تقييم الطبيب المُحيل': ['استعجالية — حسب تقييم الطبيب المُحيل', 'Urgence — selon l’évaluation du médecin référent', 'Emergency — based on referring doctor assessment'],
  'تواصل كتابي خاص': ['تواصل كتابي خاص', 'Messagerie privée', 'Private text communication'],
  'رسائل المرضى': ['رسائل المرضى', 'Messages des patients', 'Patient messages'],
  'التواصل داخل المنصة بالرسائل النصية فقط؛ لا تتوفر مكالمات صوتية أو مرئية. الرسائل ليست للطوارئ ولا تضمن رداً فورياً، ولا تتضمن مرفقات أو إشعارات فورية، ولا تمنح بحد ذاتها إذناً لفتح الملف الطبي.': ['التواصل داخل المنصة بالرسائل النصية فقط؛ لا تتوفر مكالمات صوتية أو مرئية. الرسائل ليست للطوارئ ولا تضمن رداً فورياً، ولا تتضمن مرفقات أو إشعارات فورية، ولا تمنح بحد ذاتها إذناً لفتح الملف الطبي.', 'La communication sur la plateforme se fait uniquement par texte. Aucun appel audio ou vidéo n’est disponible. Ces messages ne sont pas destinés aux urgences et ne garantissent pas une réponse immédiate. Ils ne permettent pas, à eux seuls, l’accès au dossier médical.', 'Communication on this platform is text-only; audio and video calls are unavailable. Messages are not for emergencies and do not guarantee an immediate reply. They do not include attachments or instant notifications and do not grant access to medical records.'],
  'تحديث الرسائل': ['تحديث الرسائل', 'Actualiser les messages', 'Refresh messages'],
  'إغلاق المحادثة': ['إغلاق المحادثة', 'Fermer la conversation', 'Close conversation'],
  'اكتب رسالة نصية...': ['اكتب رسالة نصية...', 'Écrivez un message…', 'Write a text message…'],
  'نص الرسالة': ['نص الرسالة', 'Texte du message', 'Message text'],
  'لا توجد محادثات واردة. يبدأ المريض المحادثة باستخدام رمزك المهني.': ['لا توجد محادثات واردة. يبدأ المريض المحادثة باستخدام رمزك المهني.', 'Aucune conversation entrante. Le patient peut commencer une conversation avec votre code professionnel.', 'No incoming conversations. Patients can start one using your professional code.'],
  'المحادثة مغلقة للكتابة، ويمكن للمريض بدء محادثة جديدة.': ['المحادثة مغلقة للكتابة، ويمكن للمريض بدء محادثة جديدة.', 'Cette conversation est fermée. Le patient peut en démarrer une nouvelle.', 'This conversation is closed. The patient can start a new one.'],
  'مفتوحة': ['مفتوحة', 'Ouverte', 'Open'],
  'مغلقة': ['مغلقة', 'Fermée', 'Closed'],
  'فتح ملف المريض': ['فتح ملف المريض', 'Ouvrir le dossier du patient', 'Open patient record'],
  'وصول مريض مصرح به': ['وصول مريض مصرح به', 'Accès autorisé au patient', 'Authorized patient access'],
  'رمز المريض': ['رمز المريض', 'Code patient', 'Patient code'],
  'الصحة الأساسية': ['الصحة الأساسية', 'Informations de santé essentielles', 'Core health information'],
  'الأدوية والنتائج والتصوير': ['الأدوية والنتائج والتصوير', 'Médicaments, résultats et imagerie', 'Medications, results, and imaging'],
  'التسلسل الزمني': ['التسلسل الزمني', 'Historique', 'Timeline'],
  'الحالات المزمنة': ['الحالات المزمنة', 'Maladies chroniques', 'Chronic conditions'],
  'الحساسيات': ['الحساسيات', 'Allergies', 'Allergies'],
  'فصيلة الدم': ['فصيلة الدم', 'Groupe sanguin', 'Blood type'],
  'ضغط الدم': ['ضغط الدم', 'Tension artérielle', 'Blood pressure'],
  'الطول': ['الطول', 'Taille', 'Height'],
  'الوزن': ['الوزن', 'Poids', 'Weight'],
  'عمليات سابقة': ['عمليات سابقة', 'Interventions antérieures', 'Previous surgeries'],
  'مستندات المريض': ['مستندات المريض', 'Documents du patient', 'Patient documents'],
  'ملخص سريري': ['ملخص سريري', 'Résumé clinique', 'Clinical summary'],
  'ملاحظاتك الخاصة': ['ملاحظاتك الخاصة', 'Vos notes privées', 'Your private notes'],
  'ملاحظة خاصة للطبيب فقط': ['ملاحظة خاصة للطبيب فقط', 'Note privée réservée au médecin', 'Private note for the doctor only'],
  'الاستشارة الجديدة': ['الاستشارة الجديدة', 'Nouvelle consultation', 'New consultation'],
  'تسجيل SOAP والاستشارة': ['تسجيل SOAP والاستشارة', 'Saisie SOAP et consultation', 'SOAP notes and consultation'],
  'ملء قالب SOAP': ['ملء قالب SOAP', 'Remplir le modèle SOAP', 'Fill SOAP template'],
  'الفحص السريري': ['الفحص السريري', 'Examen clinique', 'Clinical examination'],
  'خطة العلاج والملاحظات': ['خطة العلاج والملاحظات', 'Plan de traitement et notes', 'Treatment plan and notes'],
  'ملاحظات الاستشارة العامة': ['ملاحظات الاستشارة العامة', 'Notes générales de consultation', 'General consultation notes'],
  'حفظ الاستشارة في تسلسل المريض': ['حفظ الاستشارة في تسلسل المريض', 'Enregistrer la consultation dans l’historique du patient', 'Save consultation to patient timeline'],
  'دواء': ['دواء', 'Médicament', 'Medication'],
  'اسم الدواء': ['اسم الدواء', 'Nom du médicament', 'Medication name'],
  'تعليمات الدواء': ['تعليمات الدواء', 'Instructions du médicament', 'Medication instructions'],
  'اختيار المريض والمختبر': ['اختيار المريض والمختبر', 'Choisir le patient et le laboratoire', 'Select patient and laboratory'],
  'طلبات التحاليل': ['طلبات التحاليل', 'Demandes d’analyses', 'Lab requests'],
  'ربط المريض بطلب التحاليل': ['ربط المريض بطلب التحاليل', 'Associer le patient à une demande d’analyses', 'Link patient to lab request'],
  'الفحوص الشائعة': ['الفحوص الشائعة', 'Analyses courantes', 'Common tests'],
  'الفترة المعروضة:': ['الفترة المعروضة:', 'Période affichée :', 'Displayed period:'],
  'التقارير': ['التقارير', 'Rapports', 'Reports'],
  'إدارة المواعيد والتوافر': ['إدارة المواعيد والتوافر', 'Gestion des rendez-vous et disponibilités', 'Appointments and availability'],
  'تقويم العمل': ['تقويم العمل', 'Calendrier de travail', 'Work calendar'],
  'إضافة فتحة أو حظر وقت': ['إضافة فتحة أو حظر وقت', 'Ajouter un créneau ou bloquer une période', 'Add a slot or block time'],
  'حفظ التوافر': ['حفظ التوافر', 'Enregistrer les disponibilités', 'Save availability'],
  'تسجيل الإجازة': ['تسجيل الإجازة', 'Enregistrer le congé', 'Save day off'],
  'تاريخ ووقت البداية': ['تاريخ ووقت البداية', 'Date et heure de début', 'Start date and time'],
  'متاح': ['متاح', 'Disponible', 'Available'],
  'محظور': ['محظور', 'Bloqué', 'Blocked'],
  'فتح نتيجة بمشاركة المريض': ['فتح نتيجة بمشاركة المريض', 'Ouvrir un résultat partagé par le patient', 'Open a patient-shared result'],
  'رمز مشاركة النتائج': ['رمز مشاركة النتائج', 'Code de partage des résultats', 'Results sharing code'],
  'نتائج مشاركة مسبقة': ['نتائج مشاركة مسبقة', 'Résultats partagés précédemment', 'Previously shared results'],
  'المتابعة': ['المتابعة', 'Suivi', 'Follow-up'],
  'اختيار ولاية': ['اختيار ولاية', 'Choisir une wilaya', 'Select a province'],
  'اختر الولاية': ['اختر الولاية', 'Choisissez une wilaya', 'Choose a province'],
  'أدخل بيانات عيادتك وساعات العمل والخدمات. لا تنشر هذه المعلومات في الدليل العام تلقائياً، ولا تتضمن هذه الصفحة إدارة الموظفين أو معالجة الدفع؛ وسيلة التواصل داخل المنصة هي الرسائل النصية فقط.': ['أدخل بيانات عيادتك وساعات العمل والخدمات. لا تنشر هذه المعلومات في الدليل العام تلقائياً، ولا تتضمن هذه الصفحة إدارة الموظفين أو معالجة الدفع؛ وسيلة التواصل داخل المنصة هي الرسائل النصية فقط.', 'Renseignez les informations, horaires et services du cabinet. Ces informations ne sont pas publiées automatiquement dans l’annuaire. Cette page ne gère ni l’équipe ni les paiements ; la communication sur la plateforme se fait uniquement par texte.', 'Add your clinic details, hours, and services. They are not automatically published in the directory. This page does not manage staff or payments; platform communication is text-only.'],
  'حفظ إعدادات العيادة': ['حفظ إعدادات العيادة', 'Enregistrer les paramètres du cabinet', 'Save clinic settings'],
  'لا توجد نتائج مختبر مرئية.': ['لا توجد نتائج مختبر مرئية.', 'Aucun résultat de laboratoire visible.', 'No lab results are visible.'],
  'لا توجد أدوية مسجلة.': ['لا توجد أدوية مسجلة.', 'Aucun médicament enregistré.', 'No medications recorded.'],
  'غير مسجل': ['غير مسجل', 'Non renseigné', 'Not recorded'],
  'غير مسجلة': ['غير مسجلة', 'Non renseignée', 'Not recorded'],
  'لا توجد': ['لا توجد', 'Aucune', 'None'],
  'كل المواعيد': ['كل المواعيد', 'Tous les rendez-vous', 'All appointments'],
  'يومي': ['يومي', 'Jour', 'Day'],
  'أسبوعي': ['أسبوعي', 'Semaine', 'Week'],
  'تغيير الوقت': ['تغيير الوقت', 'Modifier l’heure', 'Change time'],
  'قبول': ['قبول', 'Accepter', 'Accept'],
  'رفض': ['رفض', 'Refuser', 'Decline'],
  'لم يحضر': ['لم يحضر', 'Absent', 'No-show'],
  'مكتمل': ['مكتمل', 'Terminé', 'Completed'],
  'إلغاء': ['إلغاء', 'Annuler', 'Cancel'],
  'إزالة': ['إزالة', 'Supprimer', 'Remove'],
  'احفظ': ['احفظ', 'Enregistrer', 'Save'],
  'تنزيل PDF': ['تنزيل PDF', 'Télécharger le PDF', 'Download PDF'],
  'جارٍ الحفظ…': ['جارٍ الحفظ…', 'Enregistrement…', 'Saving…'],
  'جارٍ تحميل الإحالات…': ['جارٍ تحميل الإحالات…', 'Chargement des références…', 'Loading referrals…'],
  'جارٍ تحميل الرسائل…': ['جارٍ تحميل الرسائل…', 'Chargement des messages…', 'Loading messages…'],
  'أدخل التاريخ والوقت الجديد بصيغة YYYY-MM-DDTHH:mm': ['أدخل التاريخ والوقت الجديد بصيغة YYYY-MM-DDTHH:mm', 'Saisissez la nouvelle date et heure au format YYYY-MM-DDTHH:mm', 'Enter the new date and time as YYYY-MM-DDTHH:mm'],
  'تم إنشاء رمز دعوة لمرة واحدة. شاركه مع الموظف عبر قناة خاصة؛ لا تُرسل المنصة البريد تلقائياً.': ['تم إنشاء رمز دعوة لمرة واحدة. شاركه مع الموظف عبر قناة خاصة؛ لا تُرسل المنصة البريد تلقائياً.', 'Un code d’invitation à usage unique a été créé. Partagez-le en privé ; la plateforme n’envoie pas automatiquement de courriel.', 'A one-time invitation code was created. Share it privately; the platform does not send email automatically.'],
  'تم إيقاف صلاحية الموظف.': ['تم إيقاف صلاحية الموظف.', 'L’accès du membre a été révoqué.', 'Staff access has been revoked.'],
  'تم نسخ رابط الدعوة. تنتهي صلاحيته بعد 48 ساعة ويُستخدم مرة واحدة.': ['تم نسخ رابط الدعوة. تنتهي صلاحيته بعد 48 ساعة ويُستخدم مرة واحدة.', 'Le lien d’invitation a été copié. Il expire dans 48 heures et ne peut être utilisé qu’une fois.', 'Invitation link copied. It expires in 48 hours and can be used once.'],
  'تعذر نسخ الرابط تلقائياً. انسخه يدوياً من الحقل.': ['تعذر نسخ الرابط تلقائياً. انسخه يدوياً من الحقل.', 'Impossible de copier le lien automatiquement. Copiez-le depuis le champ.', 'Could not copy the link automatically. Copy it from the field.'],
  'تعذر تحميل قائمة موظفي العيادة.': ['تعذر تحميل قائمة موظفي العيادة.', 'Impossible de charger la liste du personnel.', 'Could not load clinic staff.'],
  'استجابة إنشاء الدعوة غير صالحة.': ['استجابة إنشاء الدعوة غير صالحة.', 'La réponse de création de l’invitation est invalide.', 'The invitation response is invalid.'],
  'تعذر إنشاء دعوة الموظف.': ['تعذر إنشاء دعوة الموظف.', 'Impossible de créer l’invitation du membre.', 'Could not create staff invitation.'],
  'تعذر إيقاف صلاحية الموظف.': ['تعذر إيقاف صلاحية الموظف.', 'Impossible de révoquer l’accès du membre.', 'Could not revoke staff access.'],
  'انتهت الجلسة. سجّل الدخول مجدداً.': ['انتهت الجلسة. سجّل الدخول مجدداً.', 'La session a expiré. Veuillez vous reconnecter.', 'Your session expired. Please sign in again.'],
  'انتهاء الصلاحية': ['انتهاء الصلاحية', 'Expiration', 'Expires'],
  'الدعوة إلى': ['الدعوة إلى', 'Invitation pour', 'Invitation for'],
  'الصلاحية:': ['الصلاحية:', 'Accès :', 'Permission:'],
  'نسخ رابط الدعوة': ['نسخ رابط الدعوة', 'Copier le lien d’invitation', 'Copy invitation link'],
  'رابط دعوة الموظف': ['رابط دعوة الموظف', 'Lien d’invitation du membre', 'Staff invitation link'],
  'سجّل الدخول بحساب طبيب موثّق لإدارة موظفي عيادتك.': ['سجّل الدخول بحساب طبيب موثّق لإدارة موظفي عيادتك.', 'Connectez-vous avec un compte médecin vérifié pour gérer le personnel de votre cabinet.', 'Sign in with a verified doctor account to manage your clinic staff.'],
  'الاسم الظاهر': ['الاسم الظاهر', 'Nom affiché', 'Display name'],
  'الاسم مأخوذ من ملف التسجيل المهني.': ['الاسم مأخوذ من ملف التسجيل المهني.', 'Le nom provient de votre profil professionnel.', 'Name comes from your professional profile.'],
  'النشر في الدليل العام': ['النشر في الدليل العام', 'Publication dans l’annuaire public', 'Publish in public directory'],
  'حقول الدليل العام': ['حقول الدليل العام', 'Champs de l’annuaire public', 'Public directory fields'],
  'غير مُفعّل افتراضياً؛ لن يظهر ملفك إلا بموافقتك الصريحة.': ['غير مُفعّل افتراضياً؛ لن يظهر ملفك إلا بموافقتك الصريحة.', 'Désactivé par défaut ; votre profil ne sera visible qu’avec votre accord explicite.', 'Off by default; your profile appears only with your explicit consent.'],
  'تفعيل النشر في الدليل العام': ['تفعيل النشر في الدليل العام', 'Activer la publication dans l’annuaire public', 'Enable public directory listing'],
  'النشر متاح فقط بعد تحميل الملف المهني والتحقق من جاهزية الحساب.': ['النشر متاح فقط بعد تحميل الملف المهني والتحقق من جاهزية الحساب.', 'La publication est possible uniquement après le chargement du profil professionnel et la vérification du compte.', 'Publishing is available only after loading the professional profile and verifying account readiness.'],
  'النشر غير متاح حتى تكتمل مراجعة الحساب المهني.': ['النشر غير متاح حتى تكتمل مراجعة الحساب المهني.', 'La publication est indisponible jusqu’à la fin de la vérification du compte professionnel.', 'Publishing is unavailable until professional account review is complete.'],
  'النشر غير متاح لأن حالة الحساب موقوفة. تواصل مع الدعم.': ['النشر غير متاح لأن حالة الحساب موقوفة. تواصل مع الدعم.', 'La publication est indisponible car le compte est suspendu. Contactez l’assistance.', 'Publishing is unavailable because the account is suspended. Contact support.'],
  'المعاينة تعرض البيانات المحفوظة حالياً.': ['المعاينة تعرض البيانات المحفوظة حالياً.', 'L’aperçu affiche les données actuellement enregistrées.', 'Preview shows the currently saved data.'],
  'المعاينة تعرض التغييرات غير المحفوظة؛ لن يتغير ظهورك في الدليل قبل الضغط على حفظ.': ['المعاينة تعرض التغييرات غير المحفوظة؛ لن يتغير ظهورك في الدليل قبل الضغط على حفظ.', 'L’aperçu affiche les modifications non enregistrées ; votre visibilité ne changera qu’après enregistrement.', 'Preview shows unsaved changes; directory visibility changes only after saving.'],
  'خاص وغير منشور': ['خاص وغير منشور', 'Privé et non publié', 'Private and unpublished'],
  'منشور في الدليل': ['منشور في الدليل', 'Publié dans l’annuaire', 'Listed in directory'],
  'مطابق للبيانات المحفوظة': ['مطابق للبيانات المحفوظة', 'Conforme aux données enregistrées', 'Matches saved information'],
  'النشر محفوظ، لكن الدليل محجوب حتى جاهزية الحساب': ['النشر محفوظ، لكن الدليل محجوب حتى جاهزية الحساب', 'Publication enregistrée, mais l’annuaire reste masqué jusqu’à validation du compte.', 'Listing saved, but hidden until account verification is complete.'],
  'النشر مفعّل في النموذج': ['النشر مفعّل في النموذج', 'Publication activée dans le formulaire', 'Listing enabled in form'],
  'النشر متوقف في النموذج': ['النشر متوقف في النموذج', 'Publication désactivée dans le formulaire', 'Listing disabled in form'],
  'لا ينشر الهاتف أو البريد أو الوثائق أو رقم الترخيص أو بيانات المرضى أو حقول الحساب الحساسة.': ['لا ينشر الهاتف أو البريد أو الوثائق أو رقم الترخيص أو بيانات المرضى أو حقول الحساب الحساسة.', 'Aucun téléphone, e-mail, document, numéro de licence, donnée patient ou champ sensible du compte n’est publié.', 'Phone, email, documents, license number, patient data, and sensitive account fields are never published.'],
  'يتضمن الدليل العام أربعة حقول فقط عند تفعيل النشر:': ['يتضمن الدليل العام أربعة حقول فقط عند تفعيل النشر:', 'L’annuaire public n’affiche que quatre champs lorsque la publication est activée :', 'The public directory displays only four fields when listing is enabled:'],
  'تحديث الإحالات': ['تحديث الإحالات', 'Actualiser les références', 'Refresh referrals'],
  'تحديث القائمة': ['تحديث القائمة', 'Actualiser la liste', 'Refresh list'],
  'تحديث التقرير': ['تحديث التقرير', 'Actualiser le rapport', 'Refresh report'],
  'تسجيل مراجعة النتيجة': ['تسجيل مراجعة النتيجة', 'Enregistrer la révision du résultat', 'Record result review'],
  'تسجيل أنه تمت المراجعة': ['تسجيل أنه تمت المراجعة', 'Marquer comme examiné', 'Mark as reviewed'],
  'تصدير CSV': ['تصدير CSV', 'Exporter CSV', 'Export CSV'],
  'تقارير من سجلات مساحة الطبيب': ['تقارير من سجلات مساحة الطبيب', 'Rapports basés sur les données de l’espace médecin', 'Reports from doctor workspace records'],
  'الإحصاءات والتقارير': ['الإحصاءات والتقارير', 'Statistiques et rapports', 'Statistics and reports'],
  'مؤشرات الفترة': ['مؤشرات الفترة', 'Indicateurs de la période', 'Period metrics'],
  'النشاط اليومي': ['النشاط اليومي', 'Activité quotidienne', 'Daily activity'],
  'لا توجد بيانات يومية ضمن هذه الفترة.': ['لا توجد بيانات يومية ضمن هذه الفترة.', 'Aucune donnée quotidienne pour cette période.', 'No daily data for this period.'],
  'الاستشارات المسجلة': ['الاستشارات المسجلة', 'Consultations enregistrées', 'Recorded consultations'],
  'مرضى جدد': ['مرضى جدد', 'Nouveaux patients', 'New patients'],
  'نسبة الإلغاء والرفض (%)': ['نسبة الإلغاء والرفض (%)', 'Taux d’annulation et de refus (%)', 'Cancellation and rejection rate (%)'],
  'رسم يومي للمواعيد والاستشارات وطلبات التحاليل': ['رسم يومي للمواعيد والاستشارات وطلبات التحاليل', 'Graphique quotidien des rendez-vous, consultations et demandes d’analyses', 'Daily chart of appointments, consultations, and lab requests'],
  'تصفية المواعيد حسب الحالة': ['تصفية المواعيد حسب الحالة', 'Filtrer les rendez-vous par état', 'Filter appointments by status'],
  'تصفية المواعيد حسب طريقة الاستشارة': ['تصفية المواعيد حسب طريقة الاستشارة', 'Filtrer les rendez-vous par mode de consultation', 'Filter appointments by consultation type'],
  'طريقة عرض المواعيد': ['طريقة عرض المواعيد', 'Mode d’affichage des rendez-vous', 'Appointment display mode'],
  'تقويم النطاق': ['تقويم النطاق', 'Calendrier de la période', 'Range calendar'],
  'النطاق السابق': ['النطاق السابق', 'Période précédente', 'Previous range'],
  'حسب حالة الموعد المسجلة': ['حسب حالة الموعد المسجلة', 'Selon l’état enregistré du rendez-vous', 'By recorded appointment status'],
  'عرض مبني على الجدول ضمن النطاق المحدد: يشمل المواعيد المعلقة أو المؤكدة أو المعدّلة التي تقع بين ساعة قبل بدايتها وساعة بعد نهايتها. لا يثبت حضور المريض؛ لا يتوفر فحص حضور فعلي في التطبيق.': ['عرض مبني على الجدول ضمن النطاق المحدد: يشمل المواعيد المعلقة أو المؤكدة أو المعدّلة التي تقع بين ساعة قبل بدايتها وساعة بعد نهايتها. لا يثبت حضور المريض؛ لا يتوفر فحص حضور فعلي في التطبيق.', 'Vue basée sur le planning : inclut les rendez-vous en attente, confirmés ou modifiés, entre une heure avant le début et une heure après la fin. Elle ne confirme pas la présence du patient ; aucune vérification réelle de présence n’est disponible.', 'Schedule-based view: includes pending, confirmed, or changed appointments from one hour before their start until one hour after their end. It does not confirm attendance; the app has no actual attendance check.'],
  'عدد سجلات الأدوية، وليس عدد الوصفات': ['عدد سجلات الأدوية، وليس عدد الوصفات', 'Nombre d’enregistrements de médicaments, et non d’ordonnances', 'Number of medication records, not prescriptions'],
  'فترات جاهزة للتقرير': ['فترات جاهزة للتقرير', 'Périodes prêtes pour le rapport', 'Report-ready periods'],
  'مركز الأشعة الموثّق': ['مركز الأشعة الموثّق', 'Centre de radiologie vérifié', 'Verified radiology center'],
  'طلباتي ونتائج الأشعة': ['طلباتي ونتائج الأشعة', 'Mes demandes et résultats d’imagerie', 'My imaging requests and results'],
  'يُرسل الطلب إلى مركز موثّق محدد. يصلك التقرير مع مرفقات PDF والصور؛ رفع ملفات DICOM غير متاح.': ['يُرسل الطلب إلى مركز موثّق محدد. يصلك التقرير مع مرفقات PDF والصور؛ رفع ملفات DICOM غير متاح.', 'La demande est envoyée à un centre vérifié. Vous recevez le compte rendu avec les PDF et images joints ; le dépôt DICOM n’est pas disponible.', 'The request goes to a verified centre. You receive the report with attached PDFs and images; DICOM upload is not available.'],
  'المرفقات': ['المرفقات', 'Pièces jointes', 'Attachments'],
  'تنزيل': ['تنزيل', 'Télécharger', 'Download'],
  'سبب الفحص والمعلومات اللازمة للتنفيذ': ['سبب الفحص والمعلومات اللازمة للتنفيذ', 'Motif de l’examen et informations nécessaires', 'Reason for examination and required details'],
  'نوع التصوير': ['نوع التصوير', 'Type d’imagerie', 'Imaging type'],
  'موعد الفحص': ['موعد الفحص', 'Date de l’examen', 'Examination appointment'],
  'سعر الاستشارة بالدينار الجزائري': ['سعر الاستشارة بالدينار الجزائري', 'Tarif de consultation en dinars algériens', 'Consultation fee in Algerian dinars'],
  'طباعة الوصفة / حفظ PDF': ['طباعة الوصفة / حفظ PDF', 'Imprimer l’ordonnance / enregistrer en PDF', 'Print prescription / save PDF'],
  'وصفة إلكترونية متعددة الأدوية': ['وصفة إلكترونية متعددة الأدوية', 'Ordonnance électronique multi-médicaments', 'Multi-medication electronic prescription'],
  'وصلت الوصفة إلى ملف المريض. استُهلكت موافقته لمرة واحدة.': ['وصلت الوصفة إلى ملف المريض. استُهلكت موافقته لمرة واحدة.', 'L’ordonnance a été ajoutée au dossier du patient. Son autorisation à usage unique a été utilisée.', 'Prescription added to the patient record. Their one-time authorization has been used.'],
  'حسب تاريخ إنشاء الطلب': ['حسب تاريخ إنشاء الطلب', 'Selon la date de création de la demande', 'By request creation date'],
  'الحقول المنشورة في الدليل': ['الحقول المنشورة في الدليل', 'Champs publiés dans l’annuaire', 'Directory fields'],
  'الولاية': ['الولاية', 'Wilaya', 'Province'],
  'القيمة': ['القيمة', 'Valeur', 'Value'],
  'المؤشر': ['المؤشر', 'Indicateur', 'Metric'],
  'الفئة': ['الفئة', 'Catégorie', 'Category'],
  'المسار': ['المسار', 'Parcours', 'Pathway'],
  'الأولوية': ['الأولوية', 'Priorité', 'Priority'],
  'السبت': ['السبت', 'Samedi', 'Saturday'],
  'الأحد': ['الأحد', 'Dimanche', 'Sunday'],
  'الاثنين': ['الاثنين', 'Lundi', 'Monday'],
  'الثلاثاء': ['الثلاثاء', 'Mardi', 'Tuesday'],
  'الأربعاء': ['الأربعاء', 'Mercredi', 'Wednesday'],
  'الخميس': ['الخميس', 'Jeudi', 'Thursday'],
  'الجمعة': ['الجمعة', 'Vendredi', 'Friday'],
  'هذا الشهر': ['هذا الشهر', 'Ce mois-ci', 'This month'],
  'يوم إجازة': ['يوم إجازة', 'Jour de congé', 'Day off'],
  'غير محدد': ['غير محدد', 'Non défini', 'Unspecified'],
  'غير محددة': ['غير محددة', 'Non définie', 'Unspecified'],
  'غير مقروء': ['غير مقروء', 'Non lu', 'Unread'],
  'موعد المتابعة': ['موعد المتابعة', 'Rendez-vous de suivi', 'Follow-up appointment'],
  'حجز موعد المتابعة': ['حجز موعد المتابعة', 'Planifier un rendez-vous de suivi', 'Book follow-up appointment'],
  'طباعة / حفظ PDF': ['طباعة / حفظ PDF', 'Imprimer / enregistrer en PDF', 'Print / save PDF'],
  'الفترة المتاحة': ['الفترة المتاحة', 'Créneau disponible', 'Available slot'],
  'عرض الفترات المتاحة': ['عرض الفترات المتاحة', 'Afficher les créneaux disponibles', 'Show available slots'],
  'عرض الفترة': ['عرض الفترة', 'Afficher la période', 'View range'],
  'يجب أن يتكون الاختصاص من 2 إلى 120 حرفاً.': ['يجب أن يتكون الاختصاص من 2 إلى 120 حرفاً.', 'La spécialité doit comporter entre 2 et 120 caractères.', 'Specialty must be 2–120 characters long.'],
  'يجب أن يكون حسابك مهنياً موثّقاً وحالته جاهزة قبل النشر.': ['يجب أن يكون حسابك مهنياً موثّقاً وحالته جاهزة قبل النشر.', 'Votre compte professionnel doit être vérifié et prêt avant publication.', 'Your professional account must be verified and ready before publishing.'],
  'إليك': ['إليك', 'Voici', 'Here is'],
  'النطاق التالي': ['النطاق التالي', 'Période suivante', 'Next range'],
  'كل الحالات': ['كل الحالات', 'Tous les états', 'All statuses'],
  'كل الحالات المسجلة': ['كل الحالات المسجلة', 'Tous les états enregistrés', 'All recorded statuses'],
  'تحديث الفترات': ['تحديث الفترات', 'Actualiser les créneaux', 'Refresh slots'],
  'عرض مبني على الجدول': ['عرض مبني على الجدول', 'Vue basée sur le planning', 'Schedule-based view'],
  'فموي': ['فموي', 'Orale', 'Oral'],
  'طبيب': ['طبيب', 'Médecin', 'Doctor'],
  'الطبيب': ['الطبيب', 'Médecin', 'Doctor'],
  'فحص خاص': ['فحص خاص', 'Examen spécifique', 'Custom test'],
  'أشعة سينية': ['أشعة سينية', 'Radiographie', 'X-ray'],
  'إيكوغرافي': ['إيكوغرافي', 'Échographie', 'Ultrasound'],
  'سكانير': ['سكانير', 'Scanner', 'CT scan'],
  'رنين مغناطيسي': ['رنين مغناطيسي', 'IRM', 'MRI'],
  'تصوير الثدي': ['تصوير الثدي', 'Mammographie', 'Mammography'],
  'أخرى': ['أخرى', 'Autre', 'Other'],
  'حالة الطلبات والنتائج': ['حالة الطلبات والنتائج', 'État des demandes et résultats', 'Request and result status'],
  'تحديثات فورية داخل البوابة': ['تحديثات فورية داخل البوابة', 'Mises à jour en temps réel dans le portail', 'Portal updates'],
  'التحديث الفوري غير متاح حالياً؛ أعد تحميل الإشعارات يدوياً.': ['التحديث الفوري غير متاح حالياً؛ أعد تحميل الإشعارات يدوياً.', 'Les mises à jour en temps réel sont indisponibles ; actualisez les notifications manuellement.', 'Live updates are unavailable; refresh notifications manually.'],
  'منطقة الجسم': ['منطقة الجسم', 'Région du corps', 'Body region'],
  'الموعد المطلوب للفحص': ['الموعد المطلوب للفحص', 'Date souhaitée de l’examen', 'Requested examination date'],
  'حسب تاريخ حفظ الاستشارة': ['حسب تاريخ حفظ الاستشارة', 'Selon la date d’enregistrement de la consultation', 'By consultation save date'],
  'وإرساله للمختبر المختار': ['وإرساله للمختبر المختار', 'et l’envoyer au laboratoire sélectionné', 'and send it to the selected laboratory'],
  'وتظهر في التسلسل الزمني': ['وتظهر في التسلسل الزمني', 'et apparaît dans l’historique', 'and appears in the timeline'],
  'د': ['د', 'min', 'min'],
  'ملغاة أو مرفوضة': ['ملغاة أو مرفوضة', 'Annulés ou refusés', 'Cancelled or declined'],
  'المواعيد المسجلة': ['المواعيد المسجلة', 'Rendez-vous enregistrés', 'Scheduled appointments'],
  'بحث باسم المريض': ['بحث باسم المريض', 'Rechercher par nom du patient', 'Search by patient name'],
  'مواعيد ضمن نافذة الجدول الزمني': ['مواعيد ضمن نافذة الجدول الزمني', 'Rendez-vous dans la plage horaire', 'Appointments in the time window'],
  'تقويم المواعيد والفترات': ['تقويم المواعيد والفترات', 'Calendrier des rendez-vous et créneaux', 'Appointments and slots calendar'],
  'قائمة المواعيد والفترات': ['قائمة المواعيد والفترات', 'Liste des rendez-vous et créneaux', 'Appointments and slots list'],
  'لا توجد مواعيد مطابقة في النطاق المحدد.': ['لا توجد مواعيد مطابقة في النطاق المحدد.', 'Aucun rendez-vous correspondant dans la période sélectionnée.', 'No matching appointments in the selected range.'],
  'لا توجد مواعيد مطابقة للفلاتر.': ['لا توجد مواعيد مطابقة للفلاتر.', 'Aucun rendez-vous ne correspond aux filtres.', 'No appointments match the filters.'],
  'لا توجد مواعيد مجدولة ضمن نافذة الجدول الزمني والفلاتر.': ['لا توجد مواعيد مجدولة ضمن نافذة الجدول الزمني والفلاتر.', 'Aucun rendez-vous dans la plage horaire et les filtres sélectionnés.', 'No appointments in the selected time window and filters.'],
  'مريض بإذن محدود': ['مريض بإذن محدود', 'Patient avec autorisation limitée', 'Patient with limited authorization'],
  'فتح الملف المصرح به': ['فتح الملف المصرح به', 'Ouvrir le dossier autorisé', 'Open authorized record'],
  'جارٍ فتح الملف…': ['جارٍ فتح الملف…', 'Ouverture du dossier…', 'Opening record…'],
  'رمز إذن ملف المريض': ['رمز إذن ملف المريض', 'Code d’autorisation du dossier patient', 'Patient record authorization code'],
  'الإذن نشط حتى': ['الإذن نشط حتى', 'Autorisation active jusqu’au', 'Authorization active until'],
  'اسم المريض': ['اسم المريض', 'Nom du patient', 'Patient name'],
  'التاريخ': ['التاريخ', 'Date', 'Date'],
  'الطبيب المعالج': ['الطبيب المعالج', 'Médecin traitant', 'Treating doctor'],
  'حدث طبي': ['حدث طبي', 'Événement médical', 'Medical event'],
  'استشارة': ['استشارة', 'Consultation', 'Consultation'],
  'وصفة': ['وصفة', 'Ordonnance', 'Prescription'],
  'نتيجة مختبر': ['نتيجة مختبر', 'Résultat de laboratoire', 'Lab result'],
  'لا توجد أحداث زمنية مسجلة.': ['لا توجد أحداث زمنية مسجلة.', 'Aucun événement enregistré dans l’historique.', 'No timeline events recorded.'],
  'سبب الزيارة': ['سبب الزيارة', 'Motif de la visite', 'Visit reason'],
  'الأعراض': ['الأعراض', 'Symptômes', 'Symptoms'],
  'القياسات': ['القياسات', 'Mesures', 'Measurements'],
  'الفحص': ['الفحص', 'Examen', 'Examination'],
  'الأدوية الموصوفة': ['الأدوية الموصوفة', 'Médicaments prescrits', 'Prescribed medications'],
  'الجرعة': ['الجرعة', 'Posologie', 'Dosage'],
  'مرات/يوم': ['مرات/يوم', 'fois/jour', 'times/day'],
  'الملاحظات': ['الملاحظات', 'Notes', 'Notes'],
  'إضافة دواء آخر': ['إضافة دواء آخر', 'Ajouter un autre médicament', 'Add another medication'],
  'تاريخ البداية': ['تاريخ البداية', 'Date de début', 'Start date'],
  'تاريخ الانتهاء': ['تاريخ الانتهاء', 'Date de fin', 'End date'],
  'رابط موقع الخريطة (اختياري)': ['رابط موقع الخريطة (اختياري)', 'Lien de carte (facultatif)', 'Map link (optional)'],
  'اسم العيادة': ['اسم العيادة', 'Nom du cabinet', 'Clinic name'],
  'العنوان': ['العنوان', 'Adresse', 'Address'],
  'مدة الموعد': ['مدة الموعد', 'Durée du rendez-vous', 'Appointment duration'],
  'دقيقة': ['دقيقة', 'minute', 'minute'],
  'الخدمات (خدمة واحدة في كل سطر)': ['الخدمات (خدمة واحدة في كل سطر)', 'Services (un service par ligne)', 'Services (one per line)'],
  'طرق الدفع المتاحة': ['طرق الدفع المتاحة', 'Modes de paiement acceptés', 'Accepted payment methods'],
  'نقداً': ['نقداً', 'Espèces', 'Cash'],
  'بطاقة': ['بطاقة', 'Carte', 'Card'],
  'تحويل بنكي': ['تحويل بنكي', 'Virement bancaire', 'Bank transfer'],
  'أيام وساعات العمل': ['أيام وساعات العمل', 'Jours et horaires de travail', 'Working days and hours'],
  'أدخل حتى 20 خدمة، ويجب أن يتراوح اسم كل خدمة بين حرفين و120 حرفاً.': ['أدخل حتى 20 خدمة، ويجب أن يتراوح اسم كل خدمة بين حرفين و120 حرفاً.', 'Saisissez jusqu’à 20 services. Chaque nom doit comporter entre 2 et 120 caractères.', 'Enter up to 20 services. Each service name must be 2–120 characters.'],
  'لا تتوفر أوقات متابعة في التاريخ المحدد.': ['لا تتوفر أوقات متابعة في التاريخ المحدد.', 'Aucun créneau de suivi disponible à la date sélectionnée.', 'No follow-up slots are available on the selected date.'],
  'اختر تاريخ المتابعة أولاً.': ['اختر تاريخ المتابعة أولاً.', 'Choisissez d’abord la date de suivi.', 'Select a follow-up date first.'],
  'اختر تاريخ المتابعة وفتحة متاحة قبل الحفظ.': ['اختر تاريخ المتابعة وفتحة متاحة قبل الحفظ.', 'Choisissez une date de suivi et un créneau disponible avant d’enregistrer.', 'Choose a follow-up date and available slot before saving.'],
  'اختر فحصاً واحداً على الأقل.': ['اختر فحصاً واحداً على الأقل.', 'Sélectionnez au moins un examen.', 'Select at least one test.'],
  'اختر مركزاً': ['اختر مركزاً', 'Choisissez un centre', 'Choose a center'],
  'طلب الأشعة': ['طلب الأشعة', 'Demande d’imagerie', 'Imaging request'],
  'إرسال نسخة للصيدلية المنشورة (اختياري)': ['إرسال نسخة للصيدلية المنشورة (اختياري)', 'Envoyer une copie à une pharmacie publiée (facultatif)', 'Send a copy to a listed pharmacy (optional)'],
  'اختيار مختبر لاحقاً': ['اختيار مختبر لاحقاً', 'Choisir un laboratoire plus tard', 'Choose a laboratory later'],
  'مختبر يُحدد لاحقاً': ['مختبر يُحدد لاحقاً', 'Laboratoire à choisir ultérieurement', 'Laboratory to be selected later'],
  'ولاية غير محددة': ['ولاية غير محددة', 'Wilaya non précisée', 'Province not specified'],
  'النتائج': ['النتائج', 'Résultats', 'Results'],
  'التخصص': ['التخصص', 'Spécialité', 'Specialty'],
  'التشخيص': ['التشخيص', 'Diagnostic', 'Diagnosis'],
  'التوصيات': ['التوصيات', 'Recommandations', 'Recommendations'],
  'تأكيد': ['تأكيد', 'Confirmer', 'Confirm'],
  'جارٍ التنزيل…': ['جارٍ التنزيل…', 'Téléchargement…', 'Downloading…'],
  'تمت المراجعة': ['تمت المراجعة', 'Examiné', 'Reviewed'],
  'وصلت النتيجة': ['وصلت النتيجة', 'Résultat reçu', 'Result received'],
  'بانتظار التأكيد': ['بانتظار التأكيد', 'En attente de confirmation', 'Pending confirmation'],
  'مؤكد': ['مؤكد', 'Confirmé', 'Confirmed'],
  'تم تغيير الموعد': ['تم تغيير الموعد', 'Rendez-vous modifié', 'Appointment changed'],
  'مرفوض': ['مرفوض', 'Refusé', 'Declined'],
  'ملغى': ['ملغى', 'Annulé', 'Cancelled'],
  'مطلوب': ['مطلوب', 'Demandé', 'Requested'],
  'إجازة': ['إجازة', 'Congé', 'Day off'],
  'المواعيد والفترات': ['المواعيد والفترات', 'Rendez-vous et créneaux', 'Appointments and slots'],
  'حفظ': ['حفظ', 'Enregistrer', 'Save'],
  'إنشاء الطلب الإلكتروني': ['إنشاء الطلب الإلكتروني', 'Créer la demande en ligne', 'Create online request'],
  'جارٍ الفتح…': ['جارٍ الفتح…', 'Ouverture…', 'Opening…'],
  'عرض النتائج المصرح بها': ['عرض النتائج المصرح بها', 'Afficher les résultats autorisés', 'View authorized results'],
  'آخر 7 أيام': ['آخر 7 أيام', '7 derniers jours', 'Last 7 days'],
  'اختر فترة لعرض إحصاءات المواعيد والاستشارات والتحاليل.': ['اختر فترة لعرض إحصاءات المواعيد والاستشارات والتحاليل.', 'Choisissez une période pour afficher les statistiques des rendez-vous, consultations et analyses.', 'Choose a period to view appointment, consultation, and lab statistics.'],
  'اختر فترة صحيحة لا تتجاوز 31 يوماً.': ['اختر فترة صحيحة لا تتجاوز 31 يوماً.', 'Choisissez une période valide de 31 jours maximum.', 'Choose a valid period of no more than 31 days.'],
};

const localeCodes: Record<DoctorLocale, string> = { ar: 'ar-DZ-u-nu-latn', fr: 'fr-FR', en: 'en' };
const localeIndexes: Record<DoctorLocale, number> = { ar: 0, fr: 1, en: 2 };

export function getDoctorLocaleCode(locale: DoctorLocale) {
  return localeCodes[locale];
}

export function translateDoctorText(text: string, locale: DoctorLocale) {
  const entry = translations[text.trim()];
  if (!entry) return text;
  const leading = text.match(/^\s*/)?.[0] ?? '';
  const trailing = text.match(/\s*$/)?.[0] ?? '';
  return `${leading}${entry[localeIndexes[locale]]}${trailing}`;
}

type LocaleContextValue = { locale: DoctorLocale; setLocale: (locale: DoctorLocale) => void; hydrated: boolean };
const LocaleContext = createContext<LocaleContextValue | null>(null);

export function DoctorLocaleProvider({ children }: { children: ReactNode }) {
  const [locale, setLocale] = useState<DoctorLocale>('ar');
  const [hydrated, setHydrated] = useState(false);

  useEffect(() => {
    try {
      const saved = window.localStorage.getItem(storageKey);
      if (saved === 'ar' || saved === 'fr' || saved === 'en') setLocale(saved);
    } catch {
      // Storage may be disabled; keep the Arabic default for this session.
    }
    setHydrated(true);
  }, []);

  useEffect(() => {
    const previousLang = document.documentElement.lang;
    const previousDir = document.documentElement.dir;
    document.documentElement.lang = locale;
    document.documentElement.dir = locale === 'ar' ? 'rtl' : 'ltr';
    if (hydrated) {
      try {
        window.localStorage.setItem(storageKey, locale);
      } catch {
        // The selected language still applies for this session.
      }
    }
    return () => {
      if (document.documentElement.lang === locale) document.documentElement.lang = previousLang;
      if (document.documentElement.dir === (locale === 'ar' ? 'rtl' : 'ltr')) document.documentElement.dir = previousDir;
    };
  }, [hydrated, locale]);

  const value = useMemo(() => ({ locale, setLocale, hydrated }), [locale, hydrated]);
  return <LocaleContext.Provider value={value}>{children}</LocaleContext.Provider>;
}

export function useDoctorLocale() {
  return useContext(LocaleContext) ?? {
    locale: 'ar' as DoctorLocale,
    setLocale: () => undefined,
    hydrated: false,
  };
}

export function DoctorLanguageSelector() {
  const { locale, setLocale } = useDoctorLocale();
  return (
    <label className="inline-flex items-center gap-2 rounded-xl border border-sky-100 bg-white px-3 py-2 text-sm font-bold text-brand-deep">
      <span>{translateDoctorText('لغة الواجهة', locale)}</span>
      <select
        aria-label={translateDoctorText('لغة الواجهة', locale)}
        value={locale}
        onChange={(event) => setLocale(event.target.value as DoctorLocale)}
        className="focus-ring rounded-lg bg-transparent py-1"
      >
        <option value="ar">العربية</option>
        <option value="fr">Français</option>
        <option value="en">English</option>
      </select>
    </label>
  );
}

function localizeNode(node: ReactNode, locale: DoctorLocale): ReactNode {
  if (typeof node === 'string') return translateDoctorText(node, locale);
  if (Array.isArray(node)) return node.map((child, index) => {
    const localized = localizeNode(child, locale);
    return isValidElement(localized)
      ? cloneElement(localized, { key: localized.key ?? `localized-${index}` })
      : <Fragment key={`localized-${index}`}>{localized}</Fragment>;
  });
  if (!isValidElement<Record<string, unknown>>(node)) return node;

  const props = { ...node.props };
  for (const key of ['aria-label', 'title', 'placeholder', 'alt', 'label']) {
    if (typeof props[key] === 'string') props[key] = translateDoctorText(props[key] as string, locale);
  }
  if ('children' in props) props.children = localizeNode(props.children as ReactNode, locale);
  return cloneElement(node, props);
}

export function DoctorLocalized({ children }: { children: ReactNode }) {
  const { locale } = useDoctorLocale();
  return <>{localizeNode(children, locale)}</>;
}
