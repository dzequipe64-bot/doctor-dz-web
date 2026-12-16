'use client';

import { useCallback, useEffect, useState } from 'react';

export type FacilityLocale = 'ar' | 'fr';
const storageKey = 'facility-portal-locale';
const changeEvent = 'facility-locale-change';

// Arabic source text -> French. Anything missing falls back to the Arabic text.
const fr: Record<string, string> = {
  // Names and generic words
  'العيادة': 'la clinique', 'المستشفى': 'l’hôpital', 'عيادتي': 'Ma clinique', 'مستشفاي': 'Mon hôpital',
  'جارٍ التحميل…': 'Chargement…', 'حفظ': 'Enregistrer', 'إلغاء': 'Annuler', 'إزالة': 'Retirer', 'حذف': 'Supprimer',
  'السابق': 'Précédent', 'التالي': 'Suivant', 'حفظ ومتابعة': 'Enregistrer et continuer', 'اختر…': 'Choisir…',
  'أخرى': 'Autre', 'الدور': 'Rôle', 'دعوة': 'Inviter', 'حتى': 'jusqu’au', 'العربية': 'العربية', 'Français': 'Français',
  // Home
  'بدء تسجيل العيادة': 'Commencer l’inscription de la clinique', 'متابعة ملف العيادة': 'Reprendre le dossier de la clinique',
  'بدء تسجيل المستشفى': 'Commencer l’inscription de l’hôpital', 'متابعة ملف المستشفى': 'Reprendre le dossier de l’hôpital',
  'فتح فضاء العيادة': 'Ouvrir l’espace clinique',
  'فتح فضاء المستشفى': 'Ouvrir l’espace hôpital',
  'اعتُمدت مؤسستك. فضاء العيادة مفعّل: افتحه من الزر أدناه.': 'Votre établissement est approuvé. Son espace est actif : ouvrez-le avec le bouton ci-dessous.',
  'اعتُمدت مؤسستك. فضاء المستشفى مفعّل ومجاني: افتحه من الزر أدناه.': 'Votre établissement est approuvé. Son espace est actif et gratuit : ouvrez-le avec le bouton ci-dessous.',
  'ملفك قيد المراجعة. لا تبدأ التجربة المجانية قبل اعتماد الإدارة.': 'Votre dossier est en cours d’examen. L’essai gratuit ne démarre qu’après l’approbation de l’administration.',
  'ملفك قيد المراجعة. لا يوجد اشتراك أو دفع في حساب المستشفى.': 'Votre dossier est en cours d’examen. Un compte hôpital n’a ni abonnement ni paiement.',
  'تعذر تحميل ملف العيادة.': 'Impossible de charger le dossier.', 'إعداد تسجيل الدخول غير مكتمل.': 'La configuration de connexion est incomplète.',
  'حالة التحقق الإداري': 'Statut de vérification administrative', 'لم يبدأ التسجيل': 'Inscription non commencée',
  'أُرسل الملف بتاريخ': 'Dossier envoyé le',
  'طلبت الإدارة وثائق إضافية أو تصحيحًا. راجع التعليقات أدناه ثم أعد الإرسال.': 'L’administration demande des documents ou des corrections. Consultez les commentaires ci-dessous puis renvoyez le dossier.',
  'لم يُعتمد الملف.': 'Le dossier n’a pas été approuvé.', 'السبب:': 'Motif :',
  'الحساب موقوف بقرار إداري. تواصل مع الدعم.': 'Le compte est suspendu par décision administrative. Contactez le support.',
  'الوثائق': 'Documents', 'تعليق الإدارة:': 'Commentaire de l’administration :', 'ملاحظة الإدارة:': 'Note de l’administration :',
  'الإشعارات': 'Notifications', 'لا توجد إشعارات بعد.': 'Aucune notification pour le moment.',
  // Status labels
  'مسودة': 'Brouillon', 'قيد المراجعة': 'En cours d’examen', 'وثائق إضافية مطلوبة': 'Documents complémentaires requis',
  'معتمدة': 'Approuvée', 'مرفوضة': 'Refusée', 'موقوفة': 'Suspendue', 'بانتظار المراجعة': 'En attente d’examen', 'مقبولة': 'Acceptée',
  'معتمد': 'Approuvé', 'مغلق': 'Fermé',
  // Manage
  'وصف العيادة': 'Description', 'الهاتف': 'Téléphone', 'هاتف ثانٍ': 'Second téléphone', 'البريد الإلكتروني': 'E-mail',
  'الموقع الإلكتروني': 'Site web', 'ساعات العمل': 'Horaires d’ouverture', 'خدمات أخرى': 'Autres services',
  'مصرَّح بها': 'Déclarés', 'بانتظار ترخيص الإدارة': 'En attente d’autorisation', 'مرخَّصة': 'Autorisés',
  'تعذر تحميل بيانات العيادة.': 'Impossible de charger les données.', 'تعذر حفظ التغييرات.': 'Impossible d’enregistrer les modifications.',
  'تحديد الموقع غير مدعوم في هذا المتصفح.': 'La géolocalisation n’est pas prise en charge par ce navigateur.',
  'حُفظ موقع المؤسسة.': 'Position de l’établissement enregistrée.',
  'تعذر تحديد موقعك. فعّل إذن الموقع في المتصفح ثم أعد المحاولة.': 'Position introuvable. Autorisez la localisation dans le navigateur puis réessayez.',
  'بوابة': 'Portail', 'إدارة بيانات': 'Gérer les données de', 'وخدماتها': 'et ses services',
  'تتاح الإدارة بعد اعتماد ملف': 'La gestion est disponible après l’approbation du dossier de', 'من الإدارة.': 'par l’administration.',
  'التجربة أو الاشتراك غير ساريين، والبيانات أدناه للقراءة فقط وهي محفوظة بالكامل.': 'L’essai ou l’abonnement n’est plus actif : les données ci-dessous sont en lecture seule et entièrement conservées.',
  'جدّد الاشتراك': 'Renouveler l’abonnement', 'حُفظت بيانات': 'Données enregistrées :', 'البيانات التشغيلية': 'Données opérationnelles',
  'الاسم الرسمي والبيانات القانونية والعنوان تُغيَّر عبر الإدارة فقط حفاظاً على صحة التوثيق.': 'La dénomination officielle, les données légales et l’adresse ne sont modifiables que par l’administration.',
  'عدد الأسرّة': 'Nombre de lits', 'عدد الغرف': 'Nombre de chambres', 'عدد المباني': 'Nombre de bâtiments',
  'يتوفر قسم استعجالات': 'Service des urgences disponible', 'يتوفر مبنى عمليات': 'Bloc opératoire disponible',
  'المنصة التقنية': 'Plateau technique', 'حُدّثت الخدمات.': 'Services mis à jour.', 'الخدمات': 'Services',
  'تتطلب ترخيصاً': 'Autorisation requise', 'حفظ الخدمات': 'Enregistrer les services', 'الظهور في الدليل العام': 'Visibilité dans l’annuaire public',
  'لا يظهر شيء للعموم إلا بتفعيلك للنشر.': 'Rien n’est public tant que vous n’activez pas la publication.',
  'تحتاج العيادة إلى تجربة أو اشتراك ساري لتظهر.': 'La clinique doit avoir un essai ou un abonnement actif pour apparaître.',
  'المستشفى لا يحتاج إلى اشتراك.': 'L’hôpital n’a pas besoin d’abonnement.',
  'تم تفعيل النشر في الدليل.': 'Publication dans l’annuaire activée.', 'أُخفيت المؤسسة من الدليل.': 'Établissement retiré de l’annuaire.',
  'نشر': 'Publier', 'في الدليل العام': 'dans l’annuaire public', 'الموقع:': 'Position :', 'غير محدد': 'Non définie',
  'استخدام موقعي الحالي': 'Utiliser ma position actuelle', 'نُشر الشعار في الدليل.': 'Logo publié dans l’annuaire.',
  'تحديث الشعار المنشور': 'Mettre à jour le logo publié', 'نشر الشعار': 'Publier le logo',
  'قف داخل المؤسسة عند الضغط على زر الموقع لتكون الإحداثيات دقيقة. الإحداثيات تظهر للعموم عند النشر.': 'Placez-vous dans l’établissement en appuyant sur le bouton pour des coordonnées précises. Les coordonnées sont publiques à la publication.',
  // Staff
  'تعذر تحميل الفريق.': 'Impossible de charger l’équipe.', 'تعذر تنفيذ العملية.': 'Opération impossible.',
  'الفريق والصلاحيات': 'Équipe et autorisations', 'البريد الإلكتروني للموظف': 'E-mail du collaborateur',
  'رابط الدعوة (صالح 48 ساعة، لمرة واحدة). أرسله للموظف بنفسك؛ لا يُرسل بريداً تلقائياً:': 'Lien d’invitation (valable 48 h, usage unique). Transmettez-le vous-même au collaborateur ; aucun e-mail n’est envoyé :',
  'دعوة معلّقة:': 'Invitation en attente :', 'لا يوجد موظفون بعد.': 'Aucun collaborateur pour le moment.', 'موقوف)': 'suspendu)',
  'المدير العام': 'Directeur général', 'المدير التقني': 'Directeur technique', 'مسؤول إداري': 'Responsable administratif',
  'رئيس مصلحة': 'Chef de service', 'طبيب': 'Médecin', 'ممرض': 'Infirmier', 'تقني': 'Technicien', 'سكرتير طبي': 'Secrétaire médical',
  'محاسب': 'Comptable', 'مسؤول مخزون': 'Responsable des stocks', 'مسؤول معلوماتية': 'Responsable informatique',
  // Billing
  'تعذر تحميل حالة الاشتراك.': 'Impossible de charger l’abonnement.', 'الاشتراك': 'Abonnement', 'ينتهي في': 'Se termine le',
  'يوماً': 'jours', 'الميزات المدفوعة مقيّدة حالياً، وبيانات العيادة ووثائقها محفوظة بالكامل.': 'Les fonctions payantes sont restreintes ; les données et documents de la clinique sont intégralement conservés.',
  'أُرسل الإثبات في': 'Justificatif envoyé le', 'ولن يُفعّل الاشتراك قبل موافقة الإدارة.': 'et l’abonnement ne sera activé qu’après l’accord de l’administration.',
  'رُفض إثبات الدفع السابق': 'Le justificatif de paiement précédent a été refusé', 'دج': 'DA',
  'تجديد الاشتراك عبر CCP': 'Renouveler par virement CCP', 'عرض خطط الاشتراك': 'Voir les formules d’abonnement',
  'لم يبدأ — تبدأ التجربة بعد موافقة الإدارة': 'Non démarré — l’essai commence après l’approbation',
  'تجربة مجانية نشطة': 'Essai gratuit actif', 'انتهت التجربة المجانية': 'Essai gratuit terminé',
  'إثبات الدفع قيد المراجعة': 'Justificatif de paiement en cours d’examen', 'اشتراك نشط': 'Abonnement actif', 'انتهى الاشتراك': 'Abonnement expiré',
  // Registration
  'معلومات عامة': 'Informations générales', 'معلومات قانونية': 'Informations légales', 'المراجعة والإرسال': 'Vérification et envoi',
  'الجهة والإدارة': 'Tutelle et direction', 'طالب الحساب': 'Demandeur du compte', 'تسجيل العيادة الخاصة': 'Inscription de la clinique privée',
  'تسجيل المستشفى': 'Inscription de l’hôpital', 'لا تبدأ التجربة المجانية قبل اعتماد الإدارة للملف.': 'L’essai gratuit ne démarre qu’après l’approbation du dossier par l’administration.',
  'الوصول إلى المنصة مجاني بلا اشتراك ولا دفع، ويتفعّل بعد اعتماد الإدارة للملف.': 'L’accès à la plateforme est gratuit, sans abonnement ni paiement, et s’active après l’approbation du dossier.',
  'تعذر حفظ هذه الخطوة.': 'Impossible d’enregistrer cette étape.', 'تعذر رفع الملف.': 'Impossible de téléverser le fichier.',
  'تعذر حذف الوثيقة.': 'Impossible de supprimer le document.', 'تعذر إرسال الملف.': 'Impossible d’envoyer le dossier.',
  'الملف غير مكتمل. أكمل العناصر التالية ثم أعد الإرسال.': 'Dossier incomplet. Complétez les éléments suivants puis renvoyez.',
  'أكمل العنوان والولاية والبلدية.': 'Renseignez l’adresse, la wilaya et la commune.', 'أدخل الهاتف الرئيسي.': 'Saisissez le téléphone principal.',
  'أدخل البريد المهني.': 'Saisissez l’e-mail professionnel.', 'أدخل السعة بالأسرّة.': 'Saisissez la capacité en lits.',
  'أدخل الجهة الوصية واسم مدير المؤسسة.': 'Saisissez l’autorité de tutelle et le nom du directeur.',
  'أدخل اسم طالب إنشاء الحساب وهاتفه.': 'Saisissez le nom et le téléphone du demandeur.', 'أدخل اسم المدير العام.': 'Saisissez le nom du directeur général.',
  'اختر الشكل القانوني وأدخل اسم الممثل القانوني.': 'Choisissez la forme juridique et saisissez le représentant légal.',
  'أدخل اسم المدير التقني ورقم تسجيله في هيئة الأطباء.': 'Saisissez le directeur technique et son numéro d’inscription à l’Ordre des médecins.',
  'اختر خدمة طبية واحدة على الأقل.': 'Choisissez au moins un service médical.', 'حالة ملف': 'Statut du dossier',
  'سجّل الدخول بحساب': 'Connectez-vous avec un compte', 'لإكمال التسجيل.': 'pour terminer l’inscription.',
  'خطوات التسجيل': 'Étapes d’inscription', 'ما هو وضع مستشفاك؟': 'Quel est le statut de votre hôpital ?', 'مستشفى خاص': 'Hôpital privé', 'مستشفى عمومي': 'Hôpital public',
  'لا يمكن تغيير وضع المؤسسة بعد حفظ الملف.': 'Le statut de l’établissement ne peut plus changer après l’enregistrement.',
  'السعة بالأسرّة': 'Capacité en lits', 'يتوفر قسم الاستعجالات (يُراجع إداريًا)': 'Service des urgences (vérifié par l’administration)',
  'يتوفر مجمع عمليات جراحية (يُراجع إداريًا)': 'Bloc opératoire (vérifié par l’administration)',
  'المنصة التقنية (التجهيزات والأقسام التقنية)': 'Plateau technique (équipements et services techniques)',
  'الاسم التجاري': 'Nom commercial', 'العنوان': 'Adresse', 'الولاية': 'Wilaya', 'البلدية': 'Commune', 'الرمز البريدي': 'Code postal',
  'خط العرض (اختياري)': 'Latitude (facultatif)', 'خط الطول (اختياري)': 'Longitude (facultatif)', 'الهاتف الرئيسي': 'Téléphone principal',
  'البريد المهني': 'E-mail professionnel', 'الموقع الإلكتروني (اختياري)': 'Site web (facultatif)', 'أوقات العمل': 'Horaires',
  'الشعار (JPG أو PNG)': 'Logo (JPG ou PNG)', 'تم رفعه': 'Téléversé', 'احفظ هذه الخطوة أولًا ثم ارفع الشعار.': 'Enregistrez d’abord cette étape puis téléversez le logo.',
  'الجهة الوصية': 'Autorité de tutelle', 'اسم مدير المؤسسة': 'Nom du directeur de l’établissement', 'المسؤول الإداري': 'Responsable administratif',
  'مسؤول الإعلام الآلي': 'Responsable informatique', 'اسم طالب إنشاء الحساب': 'Nom du demandeur du compte', 'صفته أو وظيفته': 'Qualité ou fonction',
  'الشكل القانوني': 'Forme juridique', 'التسمية الاجتماعية': 'Raison sociale', 'اسم المالك أو صاحب المشروع': 'Nom du propriétaire ou porteur du projet',
  'اسم الممثل القانوني': 'Nom du représentant légal', 'اسم المدير العام': 'Nom du directeur général', 'عنوان المقر الاجتماعي': 'Adresse du siège social',
  'رقم السجل التجاري (عند الاقتضاء)': 'N° du registre de commerce (le cas échéant)', 'رقم التعريف الجبائي (NIF)': 'Numéro d’identification fiscale (NIF)',
  'رقم التعريف الإحصائي (NIS)': 'Numéro d’identification statistique (NIS)', 'معرّفات إدارية أخرى (عند الاقتضاء)': 'Autres identifiants administratifs (le cas échéant)',
  'الاسم الكامل للمدير التقني': 'Nom complet du directeur technique', 'التخصص': 'Spécialité', 'رقم التسجيل في هيئة الأطباء': 'N° d’inscription à l’Ordre des médecins',
  'الشهادة العلمية': 'Diplôme', 'وثائق المدير التقني ومؤهلاته تُرفع في خطوة «الوثائق».': 'Les documents du directeur technique sont téléversés à l’étape « Documents ».',
  'اختر الخدمات المتوفرة فعلًا. الخدمات المعلَّمة بـ «تتطلب ترخيصًا» لا تُفعَّل قبل موافقة الإدارة عليها.': 'Choisissez les services réellement disponibles. Ceux marqués « autorisation requise » ne sont activés qu’après accord de l’administration.',
  'تتطلب ترخيصًا — تُراجع إداريًا': 'Autorisation requise — vérifiée par l’administration', 'خدمات أو تخصصات أخرى': 'Autres services ou spécialités',
  'احفظ الخطوات السابقة أولًا حتى يمكن رفع الوثائق.': 'Enregistrez d’abord les étapes précédentes pour pouvoir téléverser les documents.',
  'إلزامي)': 'obligatoire)', 'اختياري)': 'facultatif)', 'ملخص الملف': 'Récapitulatif du dossier', 'الاسم الرسمي': 'Dénomination officielle',
  'مدير المؤسسة': 'Directeur de l’établissement', 'الممثل القانوني': 'Représentant légal', 'رقم هيئة الأطباء': 'N° Ordre des médecins',
  'الخدمات المختارة': 'Services choisis', 'الوثائق المرفوعة': 'Documents téléversés', 'سياسة الخصوصية': 'politique de confidentialité',
  'تقديم ملف التحقق': 'Soumettre le dossier pour vérification', 'أقرّ بصحة المعلومات والوثائق، وأوافق على': 'Je certifie l’exactitude des informations et documents, et j’accepte la',
  // Composed sentences
  'بوابة العيادة': 'Portail de la clinique',
  'بوابة المستشفى': 'Portail de l’hôpital',
  'إدارة بيانات العيادة': 'Gérer les données de la clinique',
  'إدارة بيانات المستشفى': 'Gérer les données de l’hôpital',
  'إدارة بيانات العيادة وخدماتها': 'Gérer les données et services de la clinique',
  'إدارة بيانات المستشفى وخدماتها': 'Gérer les données et services de l’hôpital',
  'سجّل الدخول بحساب العيادة لإدارة بياناتها.': 'Connectez-vous avec le compte de la clinique pour gérer ses données.',
  'سجّل الدخول بحساب المستشفى لإدارة بياناتها.': 'Connectez-vous avec le compte de l’hôpital pour gérer ses données.',
  'سجّل الدخول بحساب العيادة لمتابعة الملف.': 'Connectez-vous avec le compte de la clinique pour suivre le dossier.',
  'سجّل الدخول بحساب المستشفى لمتابعة الملف.': 'Connectez-vous avec le compte de l’hôpital pour suivre le dossier.',
  'سجّل الدخول بحساب العيادة لإكمال التسجيل.': 'Connectez-vous avec le compte de la clinique pour terminer l’inscription.',
  'سجّل الدخول بحساب المستشفى لإكمال التسجيل.': 'Connectez-vous avec le compte de l’hôpital pour terminer l’inscription.',
  'تتاح الإدارة بعد اعتماد ملف العيادة من الإدارة.': 'La gestion est disponible après l’approbation du dossier de la clinique par l’administration.',
  'تتاح الإدارة بعد اعتماد ملف المستشفى من الإدارة.': 'La gestion est disponible après l’approbation du dossier de l’hôpital par l’administration.',
  'حُفظت بيانات العيادة.': 'Données de la clinique enregistrées.',
  'حُفظت بيانات المستشفى.': 'Données de l’hôpital enregistrées.',
  'نشر العيادة في الدليل العام': 'Publier la clinique dans l’annuaire public',
  'نشر المستشفى في الدليل العام': 'Publier l’hôpital dans l’annuaire public',
  // More composed sentences
  'تُحفظ بياناتك عند كل خطوة، ويمكنك العودة لإكمالها لاحقًا. حساب المسؤول أُنشئ عند التسجيل ويرتبط بهذا الملف تلقائيًا.': 'Vos données sont enregistrées à chaque étape ; vous pouvez reprendre plus tard. Le compte responsable créé à l’inscription est lié à ce dossier.',
  ' لا تبدأ التجربة المجانية قبل اعتماد الإدارة للملف.': ' L’essai gratuit ne démarre qu’après l’approbation du dossier par l’administration.',
  ' الوصول إلى المنصة مجاني بلا اشتراك ولا دفع، ويتفعّل بعد اعتماد الإدارة للملف.': ' L’accès à la plateforme est gratuit, sans abonnement ni paiement, et s’active après l’approbation du dossier.',
  'الملف الآن في حالة «': 'Le dossier est actuellement « ',
  '» ولا يمكن تعديله. تابع الحالة من صفحة العيادة.': ' » et ne peut plus être modifié. Suivez son statut depuis la page de l’établissement.',
  'الاسم الرسمي لـالعيادة': 'Dénomination officielle de la clinique',
  'الاسم الرسمي لـالمستشفى': 'Dénomination officielle de l’hôpital',
  'أدخل الاسم الرسمي لـالعيادة.': 'Saisissez la dénomination officielle de la clinique.',
  'أدخل الاسم الرسمي لـالمستشفى.': 'Saisissez la dénomination officielle de l’hôpital.',
  'حالة ملف العيادة': 'Statut du dossier de la clinique',
  'حالة ملف المستشفى': 'Statut du dossier de l’hôpital',
  'نوع العيادة': 'Type de clinique',
  'نوع المستشفى': 'Type d’hôpital',
  'وصف المستشفى': 'Description de l’hôpital',
  'تعذر تحميل الملف.': 'Impossible de charger le dossier.',
  'الصيغ المقبولة: PDF أو JPG أو PNG (حتى 10 ميغابايت). قائمة الوثائق المطلوبة تحددها الإدارة، وبعضها مرتبط بشكلك القانوني ونشاطك.': 'Formats acceptés : PDF, JPG ou PNG (jusqu’à 10 Mo). La liste des documents requis est fixée par l’administration ; certains dépendent de votre forme juridique et de votre activité.',
  'الحساب يُنشأ باسم المؤسسة لا باسم شخص. أدخل بيانات الشخص المخوّل بطلب إنشائه، وأرفق في خطوة «الوثائق» ما يثبت صفته وتفويضه.': 'Le compte est créé au nom de l’établissement, pas d’une personne. Saisissez les données de la personne habilitée et joignez à l’étape « Documents » la preuve de sa qualité.',
  'لا يُطلب من المؤسسة العمومية سجل تجاري ولا قانون أساسي لشركة خاصة، ولا يوجد اشتراك أو دفع.': 'Un établissement public n’a pas à fournir de registre de commerce ni de statuts de société privée, et il n’y a ni abonnement ni paiement.',
  '(إلزامي)': '(obligatoire)',
  '(اختياري)': '(facultatif)',
  // Codes and notices
  'كود حسابك للتنسيق مع بقية الفئات': 'Votre code de compte pour la coordination avec les autres catégories',
  'نسخ': 'Copier',
  'تم النسخ': 'Copié',
  'رابط الدعوة': 'Lien d’invitation',
  'البحث عن صيدلية': 'Rechercher une pharmacie',
  'أُرسل الإشعار.': 'Notification envoyée.',
  'إرسال إشعار إلى حساب مسجّل': 'Envoyer une notification à un compte inscrit',
  'يصل الإشعار إلى صاحب الكود داخل Doctor DZ فقط إن كان مسجلاً. لا تُرسل ملفات طبية من هنا؛ مشاركة الملفات تتم بموافقة المريض عبر مساره المخصص.': 'La notification n’atteint le titulaire du code que s’il est inscrit sur Doctor DZ. N’envoyez pas de documents médicaux ici : le partage de fichiers se fait avec le consentement du patient via son parcours dédié.',
  'كود المستلم': 'Code du destinataire',
  'عنوان الإشعار': 'Titre de la notification',
  'نص الإشعار': 'Texte de la notification',
  'إرسال': 'Envoyer',
  // Public directory

  'مختبر': 'Laboratoire',
  'صيدلية': 'Pharmacie',
  'مركز أشعة': 'Centre de radiologie',
  'عيادة': 'Clinique',
  'مستشفى': 'Hôpital',
  'استعجالات': 'Urgences',
  'مبنى عمليات': 'Bloc opératoire',
  'سريراً': 'lits',
  'تعذر تحميل الدليل العام.': 'Impossible de charger l’annuaire.',
  'خدمة الدليل غير متاحة حالياً.': 'Le service d’annuaire est indisponible.',
  'دليل مهني عام': 'Annuaire professionnel public',
  'مقدمو الرعاية المشاركون': 'Prestataires de soins participants',
  'ابحث عن طبيب أو مختبر أو صيدلية أو مركز أشعة واطّلع على ملفه التعريفي.': 'Recherchez un médecin, un laboratoire, une pharmacie ou un centre de radiologie et consultez son profil.',
  'الرئيسية': 'Accueil',
  'الصيدليات مرتبة حسب قربها من موقعك.': 'Pharmacies triées par proximité.',
  'اعرض الصيدليات حسب الولاية أو استخدم موقعك لترتيب الأقرب.': 'Affichez les pharmacies par wilaya ou utilisez votre position pour trier les plus proches.',
  'جارٍ تحديد موقعك…': 'Localisation en cours…',
  'صيدليات قريبة مني': 'Pharmacies près de moi',
  'البحث في الدليل': 'Rechercher dans l’annuaire',
  'الاسم، الولاية، التخصص، أو الخدمة': 'Nom, wilaya, spécialité ou service',
  'تصفية الدليل حسب الفئة': 'Filtrer l’annuaire par catégorie',
  'الكل': 'Tous',
  'الأطباء': 'Médecins',
  'المختبرات': 'Laboratoires',
  'الصيدليات': 'Pharmacies',
  'مراكز الأشعة': 'Centres de radiologie',
  'العيادات': 'Cliniques',
  'المستشفيات': 'Hôpitaux',
  'جارٍ تحميل الدليل…': 'Chargement de l’annuaire…',
  'مقدمو الرعاية': 'Prestataires de soins',
  'الولاية غير محددة': 'Wilaya non précisée',
  'الهاتف:': 'Téléphone :',
  'متر': 'm',
  'كم': 'km',
  'من موقعك': 'de votre position',
  'فتح الموقع على الخريطة': 'Ouvrir sur la carte',
  'الملف التعريفي الكامل': 'Profil complet',
  'أوقات العمل:': 'Horaires :',
  'العمليات والتجارب': 'Interventions et expériences',
  'لا توجد ملفات مهنية منشورة حالياً.': 'Aucun profil professionnel publié pour le moment.',
  // Option lists
  'مؤسسة فردية (شخص طبيعي)': 'Entreprise individuelle (personne physique)', 'شركة ذات مسؤولية محدودة (SARL)': 'SARL',
  'شركة ذات شخص وحيد (EURL)': 'EURL', 'شركة مساهمة (SPA)': 'SPA', 'شركة تضامن (SNC)': 'SNC',
  'مستشفى متعدد التخصصات': 'Hôpital pluridisciplinaire', 'مستشفى تخصصي': 'Hôpital spécialisé', 'مستشفى جراحي': 'Hôpital chirurgical',
  'عيادة متعددة التخصصات': 'Clinique pluridisciplinaire', 'عيادة تخصصية': 'Clinique spécialisée', 'عيادة جراحية': 'Clinique chirurgicale',
  'عيادة استشارات': 'Clinique de consultations', 'مؤسسة عمومية استشفائية (EPH)': 'EPH', 'مؤسسة عمومية للصحة الجوارية (EPSP)': 'EPSP',
  'مركز استشفائي جامعي (CHU)': 'CHU', 'مؤسسة استشفائية جامعية (EHU)': 'EHU', 'مؤسسة استشفائية متخصصة (EHS)': 'EHS',
};

export function translateFacility(text: string, locale: FacilityLocale) {
  return locale === 'fr' ? fr[text] ?? text : text;
}

export function useFacilityLocale() {
  const [locale, setLocaleState] = useState<FacilityLocale>('ar');
  useEffect(() => {
    const read = () => setLocaleState(window.localStorage.getItem(storageKey) === 'fr' ? 'fr' : 'ar');
    read();
    window.addEventListener(changeEvent, read);
    return () => window.removeEventListener(changeEvent, read);
  }, []);
  const setLocale = useCallback((next: FacilityLocale) => {
    window.localStorage.setItem(storageKey, next);
    window.dispatchEvent(new Event(changeEvent));
  }, []);
  const t = useCallback((text: string) => translateFacility(text, locale), [locale]);
  return { locale, setLocale, t, dir: locale === 'fr' ? ('ltr' as const) : ('rtl' as const) };
}

export function FacilityLocaleToggle() {
  const { locale, setLocale } = useFacilityLocale();
  return (
    <div role="group" aria-label="Langue / اللغة" className="inline-flex gap-1 rounded-full border border-sky-200 bg-white p-1 text-xs font-bold">
      {(['ar', 'fr'] as const).map((value) => (
        <button key={value} type="button" aria-pressed={locale === value} onClick={() => setLocale(value)}
          className={`min-h-9 rounded-full px-3 ${locale === value ? 'bg-brand-dark text-white' : 'text-slate-600'}`}>
          {value === 'ar' ? 'العربية' : 'Français'}
        </button>
      ))}
    </div>
  );
}
