import { Injectable, NotFoundException, ConflictException, BadRequestException, ForbiddenException, HttpException } from '@nestjs/common';
import axios from 'axios';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository, Like, ILike, Between, In, Brackets } from 'typeorm';
import { extname } from 'path';
import { Student } from '../entities/student.entity';
import { CreateStudentDto } from '../dtos/create-student.dto';
import { UpdateStudentDto } from '../dtos/update-student.dto';
import { StudentCategory } from '../entities/student-category.entity';
import { StudentHouse } from '../entities/student-house.entity';
import { DeactivateReason } from '../entities/deactivate-reason.entity';
import { CreateStudentCategoryDto } from '../dtos/student-category.dto';
import { CreateStudentHouseDto } from '../dtos/student-house.dto';
import { CreateDeactivateReasonDto } from '../dtos/deactivate-reason.dto';
import { CreateOnlineAdmissionDto } from '../dtos/create-online-admission.dto';
import { UpdateOnlineAdmissionStatusDto } from '../dtos/update-online-admission-status.dto';
import { OnlineAdmission } from '../entities/online-admission.entity';
import { Parent } from '../entities/parent.entity';
import { StudentDocument } from '../entities/student-document.entity';
import { FeesService } from '../../finance/services/fees.service';
import { UsersService } from '../../system/services/users.service';
import { Role } from '../../auth/entities/role.entity';
import { EmailService } from '../../internal-communication/email.service';
import { SmsService } from '../../internal-communication/sms.service';
import { StudentAttendance } from '../entities/student-attendance.entity';
import { MarkAttendanceDto, BulkMarkAttendanceDto } from '../dtos/student-attendance.dto';
import { SystemSettingsService } from '../../system/services/system-settings.service';
import { MessageTemplatesService } from '../../communication/services/message-templates.service';
import { Class } from '../../academics/entities/class.entity';
import { SchoolSection } from '../../academics/entities/school-section.entity';

@Injectable()
export class StudentsService {
    constructor(
        @InjectRepository(Student)
        private studentsRepository: Repository<Student>,
        @InjectRepository(Parent)
        private parentRepository: Repository<Parent>,
        @InjectRepository(StudentDocument)
        private documentRepository: Repository<StudentDocument>,
        @InjectRepository(StudentCategory)
        private categoryRepository: Repository<StudentCategory>,
        @InjectRepository(StudentHouse)
        private houseRepository: Repository<StudentHouse>,
        @InjectRepository(DeactivateReason)
        private deactivateReasonRepository: Repository<DeactivateReason>,
        @InjectRepository(OnlineAdmission)
        private onlineAdmissionRepository: Repository<OnlineAdmission>,
        @InjectRepository(Role)
        private roleRepository: Repository<Role>,
        @InjectRepository(StudentAttendance)
        private attendanceRepo: Repository<StudentAttendance>,
        @InjectRepository(Class)
        private classRepository: Repository<Class>,
        @InjectRepository(SchoolSection)
        private schoolSectionRepository: Repository<SchoolSection>,
        private smsService: SmsService,
        private systemSettingsService: SystemSettingsService,
        private feesService: FeesService,
        private usersService: UsersService,
        private emailService: EmailService,
        private messageTemplatesService: MessageTemplatesService,
    ) { }

    // --- Online Admission Payment ---

    /* istanbul ignore next */
    async verifyAdmissionPayment(reference: string, email: string, tenantId: string): Promise<{ success: boolean; data?: any }> {
        const secretKey = process.env.PAYSTACK_SECRET_KEY;
        if (!secretKey) {
            throw new Error('PAYSTACK_SECRET_KEY not configured on server');
        }

        try {
            // 1. Verify with Paystack
            const response = await axios.get(`https://api.paystack.co/transaction/verify/${reference}`, {
                headers: {
                    Authorization: `Bearer ${secretKey}`,
                },
            });

            const data = response.data;
            if (!data.status || data.data.status !== 'success') {
                throw new BadRequestException('Payment verification failed or was unsuccessful');
            }

            // 2. Security Check: Email must match
            if (data.data.customer.email.toLowerCase() !== email.toLowerCase()) {
                throw new BadRequestException('Payment was made with a different email address');
            }

            // 3. Check if reference already used for a successful admission
            const existing = await this.onlineAdmissionRepository.findOne({
                where: { transactionReference: reference }
            });
            if (existing) {
                throw new ConflictException('This payment reference has already been used for an application');
            }

            return { success: true, data: data.data };
        } catch (error: any) {
            console.error('Paystack Verification Error:', {
                message: error.message,
                response: error.response?.data,
                status: error.response?.status
            });

            // If it's already an HttpException (like ConflictException), rethrow it
            if (error instanceof HttpException) {
                throw error;
            }

            if (error.response) {
                throw new BadRequestException(error.response.data?.message || 'Payment verification failed');
            }
            throw new BadRequestException(error.message || 'Internal payment verification error');
        }
    }

    // --- Students ---

    /* istanbul ignore next */
    async create(createStudentDto: CreateStudentDto, tenantId: string, documentFiles?: Express.Multer.File[], isOnline = false): Promise<Student> {
        const hasEmail = [createStudentDto.guardianEmail, createStudentDto.fatherEmail, createStudentDto.motherEmail].some(e => typeof e === 'string' && e.trim().length > 0 && e !== 'null' && e !== 'undefined');
        const hasPhone = [createStudentDto.guardianPhone, createStudentDto.fatherPhone, createStudentDto.motherPhone].some(p => typeof p === 'string' && p.trim().length > 0 && p !== 'null' && p !== 'undefined');
        const hasParentId = typeof createStudentDto.parentId === 'string' && createStudentDto.parentId.trim().length > 0 && createStudentDto.parentId !== 'null' && createStudentDto.parentId !== 'undefined';
        const hasSiblingId = typeof createStudentDto.siblingId === 'string' && createStudentDto.siblingId.trim().length > 0 && createStudentDto.siblingId !== 'null' && createStudentDto.siblingId !== 'undefined';

        console.log("Validation check:", { hasEmail, hasPhone, hasParentId, hasSiblingId, raw: { guardianEmail: createStudentDto.guardianEmail, guardianPhone: createStudentDto.guardianPhone, parentId: createStudentDto.parentId, siblingId: createStudentDto.siblingId } });

        if (!hasEmail && !hasPhone && !hasParentId && !hasSiblingId) {
            throw new BadRequestException('A parent phone number or email address is required for admission.');
        }

        let parent: Parent | null = null;

        // 1. Check for Sibling or Parent Link (explicit linking)
        if (createStudentDto.parentId) {
            parent = await this.parentRepository.findOne({
                where: { id: createStudentDto.parentId, tenantId }
            });
        } else if (createStudentDto.siblingId) {
            const sibling = await this.studentsRepository.findOne({
                where: { id: createStudentDto.siblingId, tenantId },
                relations: ['parent']
            });
            if (sibling && sibling.parent) {
                parent = sibling.parent;
            }
        }

        // 2. Auto-detect existing family by guardian email or phone (implicit sibling linking)
        // This allows a parent to admit multiple children using the same contact details
        // without needing to manually specify sibling linking each time.
        if (!parent) {
            const guardianEmail = createStudentDto.guardianEmail?.trim();
            const guardianPhone = createStudentDto.guardianPhone?.trim();
            const fatherEmail   = createStudentDto.fatherEmail?.trim();
            const motherEmail   = createStudentDto.motherEmail?.trim();

            // Build email candidates to match against (most reliable identifiers)
            const emailsToCheck = [guardianEmail, fatherEmail, motherEmail].filter(Boolean) as string[];

            for (const email of emailsToCheck) {
                const existingParent = await this.parentRepository.findOne({
                    where: [
                        { guardianEmail: email, tenantId },
                        { fatherEmail: email, tenantId },
                        { motherEmail: email, tenantId },
                    ]
                });
                if (existingParent) {
                    parent = existingParent;
                    console.log(`[Sibling Auto-Link] Found existing parent ${existingParent.id} via email match (${email}).`);
                    
                    // Sync with latest details from this admission
                    await this.syncParentDetails(parent.id, createStudentDto);
                    break;
                }
            }

            // Fallback: try phone match if no email match found
            if (!parent && guardianPhone) {
                const existingParentByPhone = await this.parentRepository.findOne({
                    where: [
                        { guardianPhone, tenantId },
                    ]
                });
                if (existingParentByPhone) {
                    parent = existingParentByPhone;
                    console.log(`[Sibling Auto-Link] Found existing parent ${existingParentByPhone.id} via phone match (${guardianPhone}).`);

                    // Sync with latest details
                    await this.syncParentDetails(parent.id, createStudentDto);
                }
            }
        }

        // 3. If no existing parent found at all, create a new one
        if (!parent) {
            const parentData = this.parentRepository.create({
                fatherName: createStudentDto.fatherName,
                fatherPhone: createStudentDto.fatherPhone,
                fatherEmail: createStudentDto.fatherEmail,
                fatherOccupation: createStudentDto.fatherOccupation,
                motherName: createStudentDto.motherName,
                motherPhone: createStudentDto.motherPhone,
                motherEmail: createStudentDto.motherEmail,
                motherOccupation: createStudentDto.motherOccupation,
                guardianName: createStudentDto.guardianName,
                guardianRelation: createStudentDto.guardianRelation,
                guardianPhone: createStudentDto.guardianPhone,
                guardianEmail: createStudentDto.guardianEmail,
                guardianPhoto: createStudentDto.guardianPhoto,
                guardianAddress: createStudentDto.guardianAddress,
                emergencyContact: createStudentDto.emergencyContact,
                permanentAddress: createStudentDto.permanentAddress,
                tenantId: tenantId,
            });
            parent = await this.parentRepository.save(parentData);
        }

        // 3. Create Student with Parent Link
        let { feeGroupIds, feeExclusions } = createStudentDto;
        const { session, documentTitles, mustChangePassword, ...studentData } = createStudentDto;

        // Clean UUID fields (convert "" to null)
        const uuidFields = ['classId', 'sectionId', 'categoryId', 'houseId', 'deactivateReasonId', 'discountProfileId', 'parentId'];
        uuidFields.forEach(field => {
            if ((studentData as any)[field] === '') {
                (studentData as any)[field] = null;
            }
        });

        // Handle FormData JSON strings
        if (typeof feeGroupIds === 'string') {
            try { feeGroupIds = JSON.parse(feeGroupIds); } catch (e) { }
        }
        if (typeof feeExclusions === 'string') {
            try { feeExclusions = JSON.parse(feeExclusions); } catch (e) { }
        }
        const student = this.studentsRepository.create({
            ...studentData,
            parent: parent,
            tenantId: tenantId
        } as any);
        const savedStudent = await this.studentsRepository.save(student) as any as Student;

        // 4. Save Documents if any
        if (documentFiles && documentFiles.length > 0) {
            let titles: string[] = [];
            if (documentTitles) {
                titles = typeof documentTitles === 'string'
                    ? JSON.parse(documentTitles)
                    : documentTitles;
            }

            const docs = documentFiles.map((file, index) => {
                return this.documentRepository.create({
                    title: titles[index] || file.originalname,
                    filePath: file.path,
                    fileType: extname(file.originalname).substring(1),
                    studentId: savedStudent.id,
                    tenantId: tenantId
                });
            });
            await this.documentRepository.save(docs);
        }

        // --- Simplified Fee Allocation for MVP ---
        if (Array.isArray(feeGroupIds)) {
            await this.feesService.assignFeesToStudent(savedStudent.id, feeGroupIds, tenantId, feeExclusions);
        }

        // 5. Automated User Creation & Welcome Email
        await this.provisionUserAccountsAndSendEmail(savedStudent, parent, tenantId, isOnline);

        return savedStudent;
    }

    /* istanbul ignore next */
    async provisionNewStudentCreatedOffline(studentId: string, tenantId: string): Promise<void> {
        const student = await this.studentsRepository.findOne({
            where: { id: studentId, tenantId },
            relations: ['parent']
        });
        if (!student) return;

        // Skip if already has a user account (to prevent duplicate emails)
        if (student.userId) return;

        let parent = student.parent;

        // 1. Parent Resolution & Creation
        if (!parent) {
            const email = student.guardianEmail || student.fatherEmail || student.motherEmail;
            const guardianPhone = student.guardianPhone || student.fatherPhone || student.motherPhone;

            if (email) {
                const existingParent = await this.parentRepository.findOne({
                    where: [
                        { guardianEmail: email, tenantId },
                        { fatherEmail: email, tenantId },
                        { motherEmail: email, tenantId },
                    ]
                });
                if (existingParent) parent = existingParent;
            }

            if (!parent && guardianPhone) {
                const existingParentByPhone = await this.parentRepository.findOne({
                    where: [{ guardianPhone, tenantId }]
                });
                if (existingParentByPhone) parent = existingParentByPhone;
            }

            if (!parent) {
                const parentData = this.parentRepository.create({
                    fatherName: student.fatherName,
                    fatherPhone: student.fatherPhone,
                    fatherEmail: student.fatherEmail,
                    fatherOccupation: student.fatherOccupation,
                    motherName: student.motherName,
                    motherPhone: student.motherPhone,
                    motherEmail: student.motherEmail,
                    motherOccupation: student.motherOccupation,
                    guardianName: student.guardianName,
                    guardianRelation: student.guardianRelation,
                    guardianPhone: student.guardianPhone,
                    guardianEmail: student.guardianEmail,
                    guardianPhoto: student.guardianPhoto,
                    guardianAddress: student.guardianAddress,
                    emergencyContact: student.emergencyContact,
                    permanentAddress: student.permanentAddress,
                    tenantId: tenantId,
                });
                parent = await this.parentRepository.save(parentData);
            }

            // Link parent to student
            student.parent = parent;
            student.parentId = parent.id;
            await this.studentsRepository.save(student);
        }

        // 2. User Provisioning & Emails
        await this.provisionUserAccountsAndSendEmail(student, parent, tenantId, false);
    }

    /* istanbul ignore next */
    private async provisionUserAccountsAndSendEmail(student: Student, parent: Parent | null, tenantId: string, isOnline: boolean): Promise<void> {
        try {
            const studentRole = await this.roleRepository.findOne({ where: { name: 'Student' } });
            const parentRole = await this.roleRepository.findOne({ where: { name: 'Parent' } });

            const studentIdentifier = student.admissionNo;
            const studentTempPassword = `Std@${student.admissionNo.slice(-4)}`;
            
            const studentUser = await this.usersService.findOrCreateUser(studentIdentifier, {
                firstName: student.firstName,
                lastName: student.lastName || '',
                password: studentTempPassword,
                role: 'student',
                roleId: studentRole?.id,
                tenantId: tenantId,
                photo: student.studentPhoto,
                mustChangePassword: true
            });
            await this.studentsRepository.update(student.id, { userId: studentUser.id });

            const parentEmail = parent?.guardianEmail || parent?.fatherEmail || parent?.motherEmail || null;
            const parentPhone = parent?.guardianPhone || parent?.fatherPhone || parent?.motherPhone || null;

            if (parent && (parentEmail || parent.guardianPhone)) {
                let isNewParentUser = false;
                let parentUser = null;
                
                if (parent.userId) {
                    parentUser = await this.usersService.findOne(parent.userId).catch(() => null);
                } else if (parentEmail) {
                    parentUser = await this.usersService.findByEmail(parentEmail);
                }

                const parentPassword = `Parent@${parentPhone?.slice(-4) || '1234'}`;

                if (!parentUser) {
                    isNewParentUser = true;
                    const fullName = (parent.guardianName || parent.fatherName || parent.motherName || 'Parent').trim();
                    const nameParts = fullName.split(' ');
                    const parentFirstName = nameParts[0];
                    const parentLastName = nameParts.slice(1).join(' ') || '';

                    parentUser = await this.usersService.create({
                        email: parentEmail as any,
                        firstName: parentFirstName,
                        lastName: parentLastName, 
                        password: parentEmail === studentIdentifier ? undefined : parentPassword,
                        role: 'parent',
                        roleId: parentRole?.id,
                        tenantId: tenantId,
                        photo: parent.guardianPhoto,
                        mustChangePassword: true
                    } as any);
                    await this.parentRepository.update(parent.id, { userId: parentUser.id });
                } else if (!parent.userId) {
                    await this.parentRepository.update(parent.id, { userId: parentUser.id });
                }
                
                const settings = await this.systemSettingsService.getSettings();
                let admissionLetterHtml: string | undefined = undefined;

                try {
                    const templates = await this.messageTemplatesService.findAll(tenantId);
                    const template = templates.find(t => t.name === 'Admission Template');

                    if (template && template.body) {
                        let feeBalance = 0;
                        try {
                            feeBalance = await this.feesService.getStudentCurrentBalance(student.id, tenantId);
                        } catch (e: any) {}

                        const replacements = {
                            '{first_name}': student.firstName,
                            '{student_name}': `${student.firstName} ${student.lastName || ''}`.trim(),
                            '{guardian_name}': parent.guardianName || parent.fatherName || parent.motherName || 'Parent',
                            '{admission_no}': student.admissionNo,
                            '{school_name}': settings?.schoolName || 'Our School',
                            '{portal_url}': settings?.officialWebsite || process.env.FRONTEND_URL || 'https://phjcschool.com.ng',
                            '{fee_balance}': new Intl.NumberFormat('en-NG', { style: 'currency', currency: 'NGN' }).format(feeBalance)
                        };

                        admissionLetterHtml = template.body.replace(/\n/g, '<br />');
                        Object.entries(replacements).forEach(([key, value]) => {
                            admissionLetterHtml = admissionLetterHtml?.replace(new RegExp(key, 'g'), String(value));
                        });
                    }
                } catch (e) {}

                if (parentUser.email && !parentUser.email.endsWith('.sms')) {
                    const recipientEmail = parentUser.email;
                    await this.emailService.sendConsolidatedAdmissionEmail({
                        email: recipientEmail,
                        guardianName: parentUser.firstName,
                        studentName: `${student.firstName} ${student.lastName || ''}`,
                        admissionNo: student.admissionNo,
                        parentUsername: recipientEmail,
                        parentPassword: isNewParentUser ? parentPassword : undefined,
                        studentPassword: studentTempPassword,
                        schoolName: settings?.schoolName,
                        portalUrl: settings?.officialWebsite,
                        admissionLetterHtml: admissionLetterHtml,
                        isNewUser: isNewParentUser,
                        isOnline: isOnline
                    });
                } else if (parentPhone) {
                    // Send SMS credentials since they don't have an email
                    const recipientPhone = parentPhone;
                    const parentMsg = isNewParentUser 
                        ? `Welcome to ${settings?.schoolName}! Parent login: ${recipientPhone}, pass: ${parentPassword}.`
                        : `Your child ${student.firstName} has been admitted to ${settings?.schoolName}!`;
                    const studentMsg = ` Student login: ${student.admissionNo}, pass: ${studentTempPassword}`;
                    
                    const combinedMsg = `${parentMsg}${studentMsg}`;
                    
                    await this.smsService.sendSms({
                        to: recipientPhone,
                        message: combinedMsg,
                    });
                }
            }
        } catch (error) {
            console.error('Failed to auto-provision user accounts or send welcome emails:', error);
        }
    }

    /* istanbul ignore next */
    async findAll(query: any, tenantId: string): Promise<Student[]> {
        const where: any[] = [];
        const baseWhere: any = { isActive: true, tenantId };

        const requestedClassId =
            query.classId && query.classId !== 'undefined' && query.classId !== '' ? query.classId : null;
        // classIds is the teacher's allowed scope (set by the controller), not a user filter.
        const scopedClassIds: string[] | null =
            Array.isArray(query.classIds) && query.classIds.length > 0 ? query.classIds : null;

        if (requestedClassId && scopedClassIds) {
            // Narrow to the selected class, but only if it is within the teacher's scope.
            if (!scopedClassIds.includes(requestedClassId)) return [];
            baseWhere.classId = requestedClassId;
        } else if (requestedClassId) {
            baseWhere.classId = requestedClassId;
        } else if (scopedClassIds) {
            baseWhere.classId = In(scopedClassIds);
        }
        if (query.sectionId && query.sectionId !== 'undefined' && query.sectionId !== '') {
            baseWhere.sectionId = query.sectionId;
        }
        if (query.parentId && query.parentId !== 'undefined' && query.parentId !== '') {
            baseWhere.parentId = query.parentId;
        }
        if (query.schoolSectionId && query.schoolSectionId !== 'undefined' && query.schoolSectionId !== '') {
            baseWhere.class = { schoolSectionId: query.schoolSectionId };
        }

        if (query.keyword && query.keyword.trim() !== '') {
            const keyword = `%${query.keyword.trim()}%`;
            where.push(
                { ...baseWhere, firstName: ILike(keyword) },
                { ...baseWhere, lastName: ILike(keyword) },
                { ...baseWhere, admissionNo: ILike(keyword) },
                { ...baseWhere, fatherName: ILike(keyword) },
                { ...baseWhere, motherName: ILike(keyword) },
                { ...baseWhere, guardianName: ILike(keyword) },
            );
        } else {
            where.push(baseWhere);
        }

        const results = await this.studentsRepository.find({
            where,
            relations: ['class', 'section', 'category', 'house', 'parent', 'parent.students', 'parent.students.class', 'documents', 'user', 'parent.user'],
            order: { firstName: 'ASC' },
        });

        return results;
    }

    /* istanbul ignore next */
    async findDeactivatedStudents(tenantId: string): Promise<Student[]> {
        return this.studentsRepository.find({
            where: { isActive: false, tenantId },
            relations: ['class', 'section', 'deactivateReason'],
            order: { deactivatedAt: 'DESC' },
        });
    }

    /* istanbul ignore next */
    async findOne(id: string, tenantId: string): Promise<Student & { feeGroupIds?: string[] }> {
        const student = await this.studentsRepository.findOne({
            where: [
                { id, tenantId },
                { userId: id, tenantId }
            ],
            relations: ['class', 'section', 'category', 'house', 'deactivateReason', 'parent', 'parent.students', 'parent.students.class', 'documents', 'user', 'parent.user'],
        });
        if (!student) throw new NotFoundException(`Student with ID ${id} not found`);

        // Fetch Fee Assignments
        const assignments = await this.feesService.getAssignmentsByStudent(student.id, tenantId);
        (student as any).feeGroupIds = assignments.map((a: any) => a.feeGroupId);

        // Return exclusions as well
        const exclusions: Record<string, string[]> = {};
        assignments.forEach((a: any) => {
            if (a.excludedHeadIds) {
                exclusions[a.feeGroupId] = a.excludedHeadIds;
            }
        });
        (student as any).feeExclusions = exclusions;
        (student as any).assignedFeeGroups = assignments
            .filter((a: any) => a.feeGroup)
            .map((a: any) => ({
                ...a.feeGroup,
                excludedHeadIds: a.excludedHeadIds || [],
            }));
        (student as any).feeAssignmentProtection = await this.feesService.getFeeAssignmentProtection(student.id, tenantId);
        (student as any).previousFeeAssignmentSuggestion = await this.feesService.getPreviousSessionFeeAssignmentSuggestion(student.id, tenantId);

        return student;
    }

    /* istanbul ignore next */
    async update(id: string, updateStudentDto: UpdateStudentDto, tenantId: string, documentFiles?: Express.Multer.File[]): Promise<Student> {
        const student = await this.findOne(id, tenantId);

        // Destructure metadata out
        let { feeGroupIds, feeExclusions } = updateStudentDto as any;
        const { documentTitles, siblingId, session, ...entityData } = updateStudentDto as any;

        // Parse JSON strings if they came via FormData
        if (typeof feeGroupIds === 'string') {
            try { feeGroupIds = JSON.parse(feeGroupIds); } catch (e) { }
        }
        if (typeof feeExclusions === 'string') {
            try { feeExclusions = JSON.parse(feeExclusions); } catch (e) { }
        }

        // Map of ID fields to their relation names
        const relationMap: Record<string, string> = {
            classId: 'class',
            sectionId: 'section',
            categoryId: 'category',
            houseId: 'house',
            deactivateReasonId: 'deactivateReason',
            discountProfileId: 'discountProfile',
            parentId: 'parent'
        };

        // 2. Manually update scalar fields and nullify relations if IDs change
        for (const key in entityData) {
            if (entityData.hasOwnProperty(key) && entityData[key] !== undefined) {
                const newValue = entityData[key];
                const currentValue = (student as any)[key];

                // If it's a relation ID field and it's changing, nullify the relation object
                if (relationMap[key] && newValue !== currentValue) {
                    console.log(`Relation ${key} changing from ${currentValue} to ${newValue}. Nullifying relation object: ${relationMap[key]}`);

                    // SPECIAL CASE: Manual Linking Validation (parentId matches names or email)
                    if (key === 'parentId' && newValue) {
                        const targetParent = await this.parentRepository.findOne({ where: { id: newValue, tenantId } });
                        if (!targetParent) throw new NotFoundException('Selected family record not found');

                        // Check if names or email match (flexible case-insensitive)
                        const normalize = (s: string | undefined) => (s || '').toLowerCase().trim();
                        const matchesFather = normalize(entityData.fatherName || student.fatherName) === normalize(targetParent.fatherName);
                        const matchesMother = normalize(entityData.motherName || student.motherName) === normalize(targetParent.motherName);
                        const matchesGuardian = normalize(entityData.guardianName || student.guardianName) === normalize(targetParent.guardianName);
                        const matchesEmail = normalize(entityData.email || student.email) === normalize(targetParent.guardianEmail);

                        if (!matchesFather && !matchesMother && !matchesGuardian && !matchesEmail) {
                            throw new BadRequestException(`Sibling link refused: The names or email details do not match the selected family record (Parent: ${targetParent.fatherName || targetParent.motherName || targetParent.guardianName}). Please verify the details before linking.`);
                        }
                        console.log(`Manual link validated for Parent ${targetParent.id}`);
                    }

                    (student as any)[relationMap[key]] = null;

                    // SPECIAL CASE: If Class changes, we MUST nullify Section as well (if not explicitly changing)
                    if (key === 'classId') {
                        (student as any).sectionId = null;
                        (student as any).section = null;
                    }
                }

                // Update the scalar ID column
                (student as any)[key] = newValue === '' ? null : newValue;
            }
        }

        // 3. Save the student entity
        await this.studentsRepository.save(student as any);

        // 4. Sync parent entity with updated parent/guardian fields
        // The parent entity is the source of truth for the Parent Portal.
        // Every time a student is updated, we must mirror the changes to the linked parent record.
        if (student.parentId || student.parent?.id) {
            const parentId = student.parentId || student.parent?.id;
            try {
                await this.syncParentDetails(parentId!, updateStudentDto, student);
            } catch (err) {
                console.error(`Failed to sync parent entity for student ${id}:`, err);
            }
        }

        // Save new documents if any
        if (documentFiles && documentFiles.length > 0) {
            let titles: string[] = [];
            if (updateStudentDto.documentTitles) {
                titles = typeof updateStudentDto.documentTitles === 'string'
                    ? JSON.parse(updateStudentDto.documentTitles)
                    : updateStudentDto.documentTitles;
            }

            const docs = documentFiles.map((file, index) => {
                return this.documentRepository.create({
                    title: titles[index] || file.originalname,
                    filePath: file.path,
                    fileType: extname(file.originalname).substring(1),
                    studentId: id,
                    tenantId: tenantId
                });
            });
            await this.documentRepository.save(docs);
        }

        // --- Simplified Fee Allocation for MVP ---
        if (Array.isArray(feeGroupIds)) {
            await this.feesService.assignFeesToStudent(id, feeGroupIds, tenantId, feeExclusions);
        }

        // Sync user account if photo or name changed
        if (student.userId) {
            try {
                await this.usersService.update(student.userId, {
                    firstName: student.firstName,
                    lastName: student.lastName,
                    photo: student.studentPhoto,
                    isActive: student.isActive
                });
            } catch (err) {
                console.error(`Failed to sync user account for student ${student.id}:`, err);
            }
        }

        // Return the refreshed student with all relations correctly loaded
        return (await this.findOne(id, tenantId)) as Student;
    }

    /* istanbul ignore next */
    async remove(id: string, tenantId: string): Promise<void> {
        const student = await this.findOne(id, tenantId);
        await this.studentsRepository.remove(student);
    }

    /* istanbul ignore next */
    async deactivate(id: string, tenantId: string, reasonId?: string): Promise<Student> {
        const student = await this.findOne(id, tenantId);
        student.isActive = false;
        student.deactivatedAt = new Date();
        if (reasonId) {
            student.deactivateReasonId = reasonId;
            student.deactivateReason = undefined; // Force TypeORM to use the ID and not a stale object
        }
        
        await this.studentsRepository.save(student);

        // Deactivate User account if exists
        if (student.userId) {
            try {
                await this.usersService.update(student.userId, { isActive: false });
            } catch (error: any) {
                console.warn(`Failed to deactivate associated user ${student.userId} for student ${id}:`, error.message);
            }
        }

        // Handle Parent Account Deactivation (Only if no other active children)
        if (student.parentId) {
            const parent = await this.parentRepository.findOne({
                where: { id: student.parentId, tenantId },
                relations: ['students']
            });
            
            if (parent && parent.userId) {
                const otherActiveStudents = parent.students?.filter(s => s.id !== student.id && s.isActive);
                if (!otherActiveStudents || otherActiveStudents.length === 0) {
                    try {
                        await this.usersService.update(parent.userId, { isActive: false });
                    } catch (error: any) {
                        console.warn(`Failed to deactivate parent user ${parent.userId}:`, error.message);
                    }
                }
            }
        }

        return student;
    }

    /* istanbul ignore next */
    async activate(id: string, tenantId: string): Promise<Student> {
        const student = await this.findOne(id, tenantId);
        student.isActive = true;
        student.deactivatedAt = undefined;
        student.deactivateReasonId = undefined;
        
        await this.studentsRepository.save(student);

        // Reactivate User account if exists
        if (student.userId) {
            try {
                await this.usersService.update(student.userId, { isActive: true });
            } catch (error: any) {
                console.warn(`Failed to reactivate associated user ${student.userId} for student ${id}:`, error.message);
            }
        }

        // Reactivate Parent account
        if (student.parentId) {
            const parent = await this.parentRepository.findOne({
                where: { id: student.parentId, tenantId },
            });
            if (parent && parent.userId) {
                try {
                    await this.usersService.update(parent.userId, { isActive: true });
                } catch (error: any) {
                    console.warn(`Failed to reactivate parent user ${parent.userId}:`, error.message);
                }
            }
        }

        return student;
    }

    /* istanbul ignore next */
    async removeDocument(id: string, tenantId: string): Promise<void> {
        const doc = await this.documentRepository.findOne({ where: { id, tenantId } });
        if (!doc) throw new NotFoundException(`Document with ID ${id} not found`);
        await this.documentRepository.remove(doc);
    }

    /* istanbul ignore next */
    async findByUserId(userId: string): Promise<Student | null> {
        return this.studentsRepository.findOne({
            where: { userId },
            relations: ['class', 'section'],
        });
    }

    /* istanbul ignore next */
    async resolveStudentId(userId: string, tenantId: string): Promise<string | null> {
        const student = await this.studentsRepository.findOne({
            where: { userId, tenantId },
            select: ['id']
        });
        
        if (!student) {
            console.warn(`[StudentsService] resolveStudentId: No student found for UserID: ${userId} in Tenant: ${tenantId}`);
        }
        
        return student ? student.id : null;
    }

    /* istanbul ignore next */
    async getMyChildren(userId: string, tenantId: string): Promise<any[]> {
        return this.studentsRepository.manager.query(`
            SELECT s.*, c.name as "className", sec.name as "sectionName"
            FROM students s
            JOIN parents p ON p.id = s."parentId"
            LEFT JOIN classes c ON c.id = s."classId"
            LEFT JOIN sections sec ON sec.id = s."sectionId"
            WHERE p."userId" = $1 AND s."tenantId" = $2 AND s."isActive" = true
        `, [userId, tenantId]);
    }

    /* istanbul ignore next */
    async getParentProfile(userId: string, tenantId: string): Promise<Parent | null> {
        return this.parentRepository.findOne({
            where: { userId, tenantId },
            relations: ['students', 'students.class', 'students.section']
        });
    }

    // --- Categories ---

    /* istanbul ignore next */
    async createCategory(dto: CreateStudentCategoryDto, tenantId: string): Promise<StudentCategory> {
        try {
            const category = this.categoryRepository.create({ ...dto, tenantId });
            return await this.categoryRepository.save(category);
        } catch (error: any) {
            if (error.code === '23505' || error.errno === 19 || error.code === 'ER_DUP_ENTRY') { // Postgres unique_violation or SQLite constraint or MySQL
                throw new ConflictException('Category with this name already exists');
            }
            throw error;
        }
    }

    /* istanbul ignore next */
    async findAllCategories(tenantId: string): Promise<StudentCategory[]> {
        try {
            const categories = await this.categoryRepository.find({ where: { tenantId } });
            console.log('Fetched Categories:', categories);
            return categories;
        } catch (error) {
            console.error('Error fetching categories:', error);
            throw error;
        }
    }

    /* istanbul ignore next */
    async removeCategory(id: string, tenantId: string): Promise<void> {
        await this.categoryRepository.delete({ id, tenantId });
    }

    // --- Houses ---

    /* istanbul ignore next */
    async createHouse(dto: CreateStudentHouseDto, tenantId: string): Promise<StudentHouse> {
        const house = this.houseRepository.create({ ...dto, tenantId });
        return this.houseRepository.save(house);
    }

    /* istanbul ignore next */
    async findAllHouses(tenantId: string): Promise<StudentHouse[]> {
        return this.houseRepository.find({ where: { tenantId } });
    }

    /* istanbul ignore next */
    async removeHouse(id: string, tenantId: string): Promise<void> {
        await this.houseRepository.delete({ id, tenantId });
    }

    // --- Deactivate Reasons ---

    /* istanbul ignore next */
    async createDeactivateReason(dto: CreateDeactivateReasonDto, tenantId: string): Promise<DeactivateReason> {
        const reason = this.deactivateReasonRepository.create({ ...dto, tenantId });
        return this.deactivateReasonRepository.save(reason);
    }

    /* istanbul ignore next */
    async findAllDeactivateReasons(tenantId: string): Promise<DeactivateReason[]> {
        return this.deactivateReasonRepository.find({ where: { tenantId } });
    }

    /* istanbul ignore next */
    async removeDeactivateReason(id: string, tenantId: string): Promise<void> {
        await this.deactivateReasonRepository.delete({ id, tenantId });
    }

    // --- Online Admission ---
    /* istanbul ignore next */
    private async generateAdmissionReference(tenantId: string): Promise<string> {
        const settings = await this.systemSettingsService.getSettings();
        const prefix = settings?.admissionReferencePrefix || 'ADM/';
        const year = new Date().getFullYear().toString();
        
        // Count total admissions to get the next sequence
        const count = await this.onlineAdmissionRepository.count({ where: { tenantId } });
        const sequence = (count + 1).toString().padStart(4, '0');
        
        return `${prefix}${year}/${sequence}`;
    }

    /* istanbul ignore next */
    async createOnlineAdmission(dto: CreateOnlineAdmissionDto, tenantId: string, documentFiles?: Express.Multer.File[]): Promise<OnlineAdmission> {
        console.log('Creating Online Admission with DTO:', dto);

        const hasEmail = [dto.guardianEmail, dto.fatherEmail, dto.motherEmail].some(e => typeof e === 'string' && e.trim().length > 0 && e !== 'null' && e !== 'undefined');
        const hasPhone = [dto.guardianPhone, dto.fatherPhone, dto.motherPhone].some(p => typeof p === 'string' && p.trim().length > 0 && p !== 'null' && p !== 'undefined');

        if (!hasEmail && !hasPhone) {
            throw new BadRequestException('A parent phone number or email address is required for admission.');
        }

        const referenceNumber = await this.generateAdmissionReference(tenantId);
        
        let documents: { title: string; filePath: string; fileType: string }[] = [];
        if (documentFiles && documentFiles.length > 0) {
            let titles: string[] = [];
            if (dto.documentTitles) {
                titles = typeof dto.documentTitles === 'string'
                    ? JSON.parse(dto.documentTitles)
                    : dto.documentTitles;
            }
            documents = documentFiles.map((file, index) => ({
                title: titles[index] || file.originalname,
                filePath: file.path,
                fileType: extname(file.originalname).substring(1)
            }));
        }

        const admission = this.onlineAdmissionRepository.create({ 
            ...dto, 
            referenceNumber,
            tenantId,
            documents,
            preferredClassId: dto.preferredClassId,
            paymentStatus: dto.transactionReference ? 'paid' : 'pending',
            amountPaid: dto.transactionReference ? (await this.systemSettingsService.getSettings())?.admissionFee || 0 : 0
        });
        return this.onlineAdmissionRepository.save(admission);
    }

    /* istanbul ignore next */
    async findAllOnlineAdmissions(tenantId: string): Promise<OnlineAdmission[]> {
        return this.onlineAdmissionRepository.find({
            where: { tenantId },
            relations: ['preferredClass'],
            order: { createdAt: 'DESC' },
        });
    }

    /* istanbul ignore next */
    async findOnlineAdmissionByReference(referenceNumber: string): Promise<any> {
        const admission = await this.onlineAdmissionRepository.findOne({
            where: { referenceNumber: referenceNumber.toUpperCase() },
            relations: ['preferredClass'],
        });
        if (!admission) {
            throw new NotFoundException(`Application with reference ${referenceNumber} not found`);
        }

        // Fetch extra details if approved (Login details, fees, etc.)
        if (admission.status === 'approved' && admission.admittedStudentId) {
            try {
                // Fetch student and parent info
                const student = await this.studentsRepository.findOne({
                    where: { id: admission.admittedStudentId, tenantId: admission.tenantId },
                    relations: ['parent']
                });

                const statement = await this.feesService.getStudentStatement(admission.admittedStudentId, admission.tenantId);
                
                return {
                    ...admission,
                    assignedFees: statement.assignedHeads || [],
                    parentUsername: student?.parent?.guardianEmail || null,
                    parentPassword: student?.parent?.guardianPhone ? `Prt@${student.parent.guardianPhone.replace(/\s+/g, '').slice(-4)}` : null,
                };
            } catch (e: any) {
                console.warn('Failed to fetch extra admission details for letter:', e.message);
            }
        }

        return admission;
    }

    /* istanbul ignore next */
    async findOneOnlineAdmission(id: string, tenantId: string): Promise<OnlineAdmission> {
        const admission = await this.onlineAdmissionRepository.findOne({ 
            where: { id, tenantId },
            relations: ['preferredClass']
        });
        if (!admission) throw new NotFoundException(`Online admission with ID ${id} not found`);
        return admission;
    }

    /* istanbul ignore next */
    async updateOnlineAdmissionStatus(id: string, dto: UpdateOnlineAdmissionStatusDto, tenantId: string): Promise<OnlineAdmission> {
        const admission = await this.findOneOnlineAdmission(id, tenantId);
        admission.status = dto.status;
        return this.onlineAdmissionRepository.save(admission);
    }

    /**
     * Resolves the admission prefix for a given class by looking up its school section.
     * Falls back to the global admissionNumberPrefix from system settings.
     */
    /* istanbul ignore next */
    private async resolveAdmissionPrefix(classId?: string, tenantId?: string): Promise<string> {
        // Try to resolve from class → school section → admissionPrefix
        if (classId) {
            const cls = await this.classRepository.findOne({
                where: { id: classId },
                relations: ['schoolSection'],
            });
            if (cls?.schoolSection?.admissionPrefix) {
                return cls.schoolSection.admissionPrefix;
            }
        }

        // Fallback to global system setting
        const settings = await this.systemSettingsService.getSettings();
        return settings?.admissionNumberPrefix || 'SCH/';
    }

    /* istanbul ignore next */
    private async generateNextAdmissionNumber(tenantId: string, classId?: string): Promise<string> {
        const prefix = await this.resolveAdmissionPrefix(classId, tenantId);
        const year = new Date().getFullYear().toString();
        const searchPattern = `${prefix}${year}/`;
        
        // Count students whose admissionNo starts with this prefix+year to get the next sequence
        const count = await this.studentsRepository
            .createQueryBuilder('s')
            .where('s."tenantId" = :tenantId', { tenantId })
            .andWhere('s."admissionNo" LIKE :pattern', { pattern: `${searchPattern}%` })
            .getCount();

        const sequence = (count + 1).toString().padStart(4, '0');
        return `${prefix}${year}/${sequence}`;
    }

    /**
     * Public method: returns the suggested next admission number for a given class.
     * Used by the frontend to auto-fill the admission number field.
     */
    /* istanbul ignore next */
    async getNextAdmissionNumber(classId: string, tenantId: string): Promise<{ admissionNo: string; prefix: string }> {
        const prefix = await this.resolveAdmissionPrefix(classId, tenantId);
        const year = new Date().getFullYear().toString();
        const searchPattern = `${prefix}${year}/`;

        const count = await this.studentsRepository
            .createQueryBuilder('s')
            .where('s."tenantId" = :tenantId', { tenantId })
            .andWhere('s."admissionNo" LIKE :pattern', { pattern: `${searchPattern}%` })
            .getCount();

        const sequence = (count + 1).toString().padStart(4, '0');
        return {
            admissionNo: `${prefix}${year}/${sequence}`,
            prefix,
        };
    }

    /* istanbul ignore next */
    async approveOnlineAdmission(id: string, tenantId: string, feeGroupIds?: string[], feeExclusions?: Record<string, string[]>): Promise<Student> {
        const admission = await this.findOneOnlineAdmission(id, tenantId);
        if (admission.status === 'approved') {
            throw new Error('Admission already approved');
        }

        const settings = await this.systemSettingsService.getSettings();
        const admissionNo = await this.generateNextAdmissionNumber(tenantId, admission.preferredClassId || undefined);

        // Automated Sibling/Parent Matching:
        // Try to find an existing parent with the same guardian phone or email to link siblings automatically
        let existingParentId: string | undefined = undefined;
        if (admission.guardianPhone || admission.guardianEmail) {
            const where: any[] = [];
            if (admission.guardianPhone) where.push({ guardianPhone: admission.guardianPhone, tenantId });
            if (admission.guardianEmail) where.push({ guardianEmail: admission.guardianEmail, tenantId });

            const parentMatch = await this.parentRepository.findOne({ where });
            if (parentMatch) {
                console.log(`[Online Admission] Automated Match Found: Linking to Parent ${parentMatch.id}`);
                existingParentId = parentMatch.id;
            }
        }

        // Map OnlineAdmission to CreateStudentDto
        const createStudentDto: CreateStudentDto = {
            firstName: admission.firstName,
            middleName: admission.middleName,
            lastName: admission.lastName,
            gender: admission.gender,
            dob: admission.dob,
            religion: admission.religion,
            bloodGroup: admission.bloodGroup,
            genotype: admission.genotype,
            stateOfOrigin: admission.stateOfOrigin,
            nationality: admission.nationality,
            guardianName: admission.guardianName,
            guardianPhone: admission.guardianPhone,
            guardianRelation: admission.guardianRelation,
            guardianEmail: admission.guardianEmail,
            permanentAddress: admission.permanentAddress,
            medicalConditions: admission.medicalConditions,
            fatherName: admission.fatherName || ((admission.guardianRelation || '').toLowerCase() === 'father' ? admission.guardianName : undefined),
            fatherPhone: admission.fatherPhone || ((admission.guardianRelation || '').toLowerCase() === 'father' ? admission.guardianPhone : undefined),
            fatherEmail: admission.fatherEmail || ((admission.guardianRelation || '').toLowerCase() === 'father' ? (admission.guardianEmail || undefined) : undefined),
            fatherOccupation: admission.fatherOccupation,
            motherName: admission.motherName || ((admission.guardianRelation || '').toLowerCase() === 'mother' ? admission.guardianName : undefined),
            motherPhone: admission.motherPhone || ((admission.guardianRelation || '').toLowerCase() === 'mother' ? admission.guardianPhone : undefined),
            motherEmail: admission.motherEmail || ((admission.guardianRelation || '').toLowerCase() === 'mother' ? (admission.guardianEmail || undefined) : undefined),
            motherOccupation: admission.motherOccupation,
            emergencyContact: admission.emergencyContact,
            currentAddress: admission.currentAddress,
            previousSchoolName: admission.previousSchoolName,
            lastClassPassed: admission.lastClassPassed,
            // Medical & Health Records
            specialPhysicalHealthProblems: admission.specialPhysicalHealthProblems,
            hasDisability: admission.hasDisability,
            hasAllergies: admission.hasAllergies,
            allergyDetails: admission.allergyDetails,
            familyDoctorName: admission.familyDoctorName,
            familyDoctorClinicAddress: admission.familyDoctorClinicAddress,
            familyDoctorPhone: admission.familyDoctorPhone,
            firstAidConsent: admission.firstAidConsent,
            // Faith & Religious Participation
            catholicFaithConsent: admission.catholicFaithConsent,
            isBaptized: admission.isBaptized,
            isCommunicant: admission.isCommunicant,
            // Legal & Finalization
            applicationFeeReference: admission.applicationFeeReference,
            undertakingAccepted: admission.undertakingAccepted,
            parentSignature: admission.parentSignature,
            // Core Identity
            admissionNo: admissionNo,
            admissionDate: new Date(),
            classId: admission.preferredClassId,
            studentPhoto: admission.passportPhoto,
            guardianPhoto: admission.guardianPhoto,
            email: undefined, // Online admission doesn't have student-specific email in this flow
            // Security: Force password change on first login
            mustChangePassword: true,
            feeGroupIds: feeGroupIds,
            feeExclusions: feeExclusions,
            parentId: existingParentId, // NEW: Link to existing family record if found
        };

        // Reuse existing create logic which handles parent creation/linking, fee allocation, and user provisioning
        const student = await this.create(createStudentDto, tenantId, undefined, true);

        // Convert online documents to permanent student documents
        if (admission.documents && admission.documents.length > 0) {
            const docs = admission.documents.map(d => this.documentRepository.create({
                title: d.title,
                filePath: d.filePath,
                fileType: d.fileType,
                studentId: student.id,
                tenantId: tenantId
            }));
            await this.documentRepository.save(docs);
        }

        // Update admission status and link records
        admission.status = 'approved';
        admission.finalAdmissionNo = admissionNo;
        admission.admittedStudentId = student.id;
        await this.onlineAdmissionRepository.save(admission);

        return student;
    }


    /* istanbul ignore next */
    async promote(data: { studentIds: string[], classId: string, sectionId?: string }, tenantId: string): Promise<void> {
        if (!data.studentIds || data.studentIds.length === 0) return;
        
        const updatePayload: any = {
            classId: data.classId === '' ? null : data.classId,
            sectionId: (data.sectionId === '' ? null : data.sectionId) || null
        };

        await this.studentsRepository.update({ id: In(data.studentIds), tenantId }, updatePayload);
    }

    // --- Attendance ---

    /* istanbul ignore next */
    async markAttendance(dto: MarkAttendanceDto, tenantId: string): Promise<StudentAttendance> {
        const sessionId = await this.systemSettingsService.getActiveSessionId();
        
        let attendance = await this.attendanceRepo.findOne({
            where: {
                studentId: dto.studentId,
                date: dto.date,
                tenantId,
                sessionId: sessionId || undefined
            }
        });

        if (attendance) {
            attendance.status = dto.status;
            attendance.remarks = dto.remarks;
            attendance.classId = dto.classId;
            attendance.sectionId = dto.sectionId;
            // Always ensure the session matches the current global active session
            if (sessionId) attendance.sessionId = sessionId;
        } else {
            attendance = this.attendanceRepo.create({
                ...dto,
                tenantId,
                sessionId: sessionId || undefined
            });
        }

        return this.attendanceRepo.save(attendance);
    }

    /* istanbul ignore next */
    async bulkMarkAttendance(dto: BulkMarkAttendanceDto, tenantId: string): Promise<StudentAttendance[]> {
        const results: StudentAttendance[] = [];
        for (const record of dto.records) {
            const attendance = await this.markAttendance(record, tenantId);
            results.push(attendance);

            // Send notification if student is absent
            if (record.status === 'absent') {
                this.sendAbsenceNotification(record.studentId, record.date, tenantId).catch(err => {
                    console.error(`Failed to send absence notification for student ${record.studentId}:`, err);
                });
            }
        }
        return results;
    }

    /* istanbul ignore next */
    private async sendAbsenceNotification(studentId: string, date: string, tenantId: string) {
        try {
            const student = await this.studentsRepository.findOne({
                where: { id: studentId, tenantId },
                relations: ['parent']
            });

            if (!student || !student.parent) return;

            const parentPhone = student.parent.guardianPhone;
            const parentEmail = student.parent.guardianEmail;
            const studentName = `${student.firstName} ${student.lastName}`;
            const formattedDate = new Date(date).toLocaleDateString();

            const message = `Attendance Alert: Your child, ${studentName}, was marked ABSENT today (${formattedDate}). Kindly contact the school for any clarification.`;

            if (parentPhone) {
                await this.smsService.sendSms({ to: parentPhone, message });
            }

            if (parentEmail) {
                await this.emailService.sendEmail({
                    to: parentEmail,
                    subject: `Absence Notification - ${studentName}`,
                    text: message,
                    html: `<p>${message}</p>`
                });
            }
        } catch (error) {
            console.error('Error in sendAbsenceNotification:', error);
        }
    }
    /* istanbul ignore next */
    async getStudentAttendance(studentId: string, startDate: string, endDate: string, tenantId: string): Promise<StudentAttendance[]> {
        // Resolve the student ID since the studentId parameter might actually be a userId from the auth token
        const student = await this.studentsRepository.findOne({
            where: [
                { id: studentId, tenantId },
                { userId: studentId, tenantId }
            ]
        });

        if (!student) {
            throw new NotFoundException('Student not found');
        }

        const sessionId = await this.systemSettingsService.getActiveSessionId();
        const where: any = {
            studentId: student.id,
            date: Between(startDate, endDate) as any,
            tenantId
        };
        if (sessionId) where.sessionId = sessionId;

        return this.attendanceRepo.find({
            where,
            order: { date: 'ASC' }
        });
    }

    /* istanbul ignore next */
    async getClassAttendance(classId: string, date: string, tenantId: string, sectionId?: string): Promise<StudentAttendance[]> {
        const sessionId = await this.systemSettingsService.getActiveSessionId();
        const where: any = { classId, date, tenantId };
        if (sectionId) where.sectionId = sectionId;
        if (sessionId) where.sessionId = sessionId;
        
        return this.attendanceRepo.find({
            where,
            relations: ['student']
        });
    }


    /* istanbul ignore next */
    async getAttendanceLogs(startDate: string, endDate: string, tenantId: string, classId?: string, sectionId?: string, managedClassIds?: string[]): Promise<StudentAttendance[]> {
        const sessionId = await this.systemSettingsService.getActiveSessionId();
        
        const query = this.attendanceRepo.createQueryBuilder('attendance')
            .leftJoinAndSelect('attendance.student', 'student')
            .leftJoinAndSelect('attendance.class', 'class')
            .leftJoinAndSelect('attendance.section', 'section')
            .where('attendance.tenantId = :tenantId', { tenantId })
            .andWhere('attendance.date BETWEEN :startDate AND :endDate', { startDate, endDate });

        if (sessionId) {
            query.andWhere('attendance.sessionId = :sessionId', { sessionId });
        }

        if (classId) {
            query.andWhere('attendance.classId = :classId', { classId });
        } else if (managedClassIds && managedClassIds.length > 0) {
            query.andWhere('attendance.classId IN (:...managedClassIds)', { managedClassIds });
        }

        if (sectionId) {
            // First check if this is an academic section (exists in the record)
            // or if we need to filter by school section
            query.andWhere(new Brackets((qb: any) => {
                qb.where('attendance.sectionId = :sectionId', { sectionId })
                  .orWhere('class.schoolSectionId = :sectionId', { sectionId });
            }));
        }

        query.orderBy('attendance.date', 'DESC');

        return query.getMany();
    }

    // --- Bulk Import Helpers ---

    /* istanbul ignore next */
    async validateBulk(data: any[], tenantId: string): Promise<any[]> {
        const results: any[] = [];
        
        // Fetch all dependencies to avoid multiple DB lookups in a loop
        const classes = await this.studentsRepository.query('SELECT id, name FROM "classes" WHERE "tenantId" = $1', [tenantId]);
        const sections = await this.studentsRepository.query('SELECT id, name, "classId" FROM "sections" WHERE "tenantId" = $1', [tenantId]);
        const categories = await this.categoryRepository.find({ where: { tenantId } });
        const houses = await this.houseRepository.find({ where: { tenantId } });
        const existingStudents = await this.studentsRepository.find({ where: { tenantId }, select: ['admissionNo'] });
        const admissionNos = new Set(existingStudents.map(s => s.admissionNo.toLowerCase()));

        for (const row of data) {
            const errors: string[] = [];
            const result: any = { ...row, errors: [] };

            // 1. Required Fields
            if (!row.admissionNo) errors.push('Admission Number is required');
            if (!row.firstName) errors.push('First Name is required');
            if (!row.gender) errors.push('Gender is required');
            if (!row.dob) errors.push('Date of Birth is required');
            if (!row.admissionDate) errors.push('Admission Date is required');

            // 2. Duplicate Check
            if (row.admissionNo && admissionNos.has(row.admissionNo.toString().toLowerCase())) {
                errors.push(`Duplicate Admission Number: ${row.admissionNo}`);
            }

            // 3. Resolve Dependencies (Names to IDs)
            if (row.className) {
                const cls = classes.find((c: any) => c.name.toLowerCase() === row.className.toLowerCase());
                if (cls) {
                    result.classId = cls.id;
                    if (row.sectionName) {
                        const sec = sections.find((s: any) => s.name.toLowerCase() === row.sectionName.toLowerCase() && s.classId === cls.id);
                        if (sec) result.sectionId = sec.id;
                        else errors.push(`Section "${row.sectionName}" not found in class "${row.className}"`);
                    }
                } else {
                    errors.push(`Class "${row.className}" not found`);
                }
            }

            if (row.categoryName) {
                const cat = categories.find(c => c.category.toLowerCase() === row.categoryName.toLowerCase());
                if (cat) result.categoryId = cat.id;
                else errors.push(`Category "${row.categoryName}" not found`);
            }

            if (row.houseName) {
                const house = houses.find(h => h.houseName.toLowerCase() === row.houseName.toLowerCase());
                if (house) result.houseId = house.id;
                else errors.push(`House "${row.houseName}" not found`);
            }

            result.validationStatus = errors.length > 0 ? 'Invalid' : 'Valid';
            result.errors = errors;
            results.push(result);
        }

        return results;
    }
    /* istanbul ignore next */
    private async syncParentDetails(parentId: string, sourceDto: any, studentFallback?: Student): Promise<void> {
        const parentUpdateFields: Partial<Parent> = {};
        const fieldsToSync: (keyof Parent)[] = [
            'fatherName', 'fatherPhone', 'fatherEmail', 'fatherOccupation',
            'motherName', 'motherPhone', 'motherEmail', 'motherOccupation',
            'guardianName', 'guardianRelation', 'guardianPhone', 'guardianEmail',
            'guardianPhoto', 'guardianAddress', 'emergencyContact', 'permanentAddress'
        ];

        for (const field of fieldsToSync) {
            // Prioritize value from DTO (explicit update)
            let val = sourceDto[field];
            
            // If DTO is missing the field, fallback to student's current value
            if (val === undefined && studentFallback) {
                val = (studentFallback as any)[field];
            }

            if (val !== undefined) {
                (parentUpdateFields as any)[field] = val === '' ? null : val;
            }
        }

        if (Object.keys(parentUpdateFields).length > 0) {
            await this.parentRepository.update(parentId, parentUpdateFields);
            
            // CRITICAL: Sync the User account photo if guardianPhoto was updated
            if (parentUpdateFields.guardianPhoto) {
                const parent = await this.parentRepository.findOne({ where: { id: parentId } });
                if (parent && parent.userId) {
                    try {
                        await this.usersService.update(parent.userId, {
                            photo: parent.guardianPhoto
                        });
                        console.log(`[Parent User Sync] Synced photo to User account ${parent.userId}`);
                    } catch (e) {
                        console.error('Failed to sync photo to Parent User account:', e);
                    }
                }
            }
        }
    }
}

